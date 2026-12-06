import { backoffDelay } from './backoff';
import {
  ROOM_EVENT_TYPES,
  newId,
  type AckPayload,
  type Action,
  type Envelope,
  type ServerMessage,
  type WelcomePayload,
  type WsErrorPayload,
} from './protocol';

/** Minimal WebSocket surface so tests can inject a fake. */
export interface WebSocketLike {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type ConnectionPhase =
  | 'idle' // not started
  | 'connecting' // first attempt
  | 'syncing' // socket open, waiting for welcome / snapshot
  | 'connected'
  | 'reconnecting' // waiting for a retry or opening a new socket after a drop
  | 'offline' // browser reports no network; paused
  | 'fatal'; // auth/origin failure: stop and re-login

export interface ConnectionStatus {
  phase: ConnectionPhase;
  attempt: number;
  /** epoch ms of the next retry while `reconnecting` */
  retryAt: number | null;
  fatal?: 'unauthorized' | 'forbidden';
  /** Everything since the first drop (for the banner). */
  everConnected: boolean;
}

export type SocketTarget = { kind: 'none' } | { kind: 'lobby' } | { kind: 'room'; roomId: string };

export type AuthProbe = () => Promise<'ok' | 'unauthorized' | 'forbidden' | 'unknown'>;

export interface SocketOptions {
  /** Builds the socket URL from a freshly fetched single-use ticket. */
  url: (ticket: string) => string;
  /**
   * Fetches a new single-use WS ticket (`POST /api/ws/ticket`) before every connect/reconnect.
   * Rejecting with `{status: 401|403}` is an auth failure (fatal); anything else is a network
   * failure and goes through the normal backoff. Omit only in tests that need no ticket.
   */
  fetchTicket?: () => Promise<string>;
  createSocket: (url: string) => WebSocketLike;
  /** highest chat id seen so far (sent in room.resume) */
  getLastChatId?: () => number | undefined;
  probeAuth?: AuthProbe;
  random?: () => number;
  now?: () => number;
  pingIntervalMs?: number;
  pongTimeoutMs?: number;
  /** pending ops older than this are rejected (not retried forever while offline) */
  pendingTtlMs?: number;
}

export interface AckResult {
  status?: 'applied' | 'duplicate';
  version?: number;
}

export class ActionRejected extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ActionRejected';
  }
}

/** Minimum reconnect delay after a 1008 close (rate limited / session revoked). */
const RATE_LIMIT_BACKOFF_MS = 5000;

/** Errors after which retrying the same request can never succeed. */
const TERMINAL_CODES = new Set([
  'not_your_turn',
  'illegal_action',
  'game_over',
  'not_seated',
  'not_a_member',
  'kicked_from_room',
  'forfeited',
  'validation_failed',
  'bad_payload',
  'bad_envelope',
  'unknown_type',
  'unsupported_version',
]);

interface PendingOp {
  /** idempotency key: action_id / client_msg_id */
  id: string;
  type: 'game.action' | 'chat.send';
  payload: Record<string, unknown>;
  createdAt: number;
  lastSeq: number | null;
  resolve: (r: AckResult) => void;
  reject: (e: Error) => void;
  ttlTimer?: ReturnType<typeof setTimeout>;
}

const OPEN = 1;

type Listener<T> = (v: T) => void;

/**
 * Reconnecting WebSocket client for docs/protocol.md §4.
 *
 * - exponential backoff + jitter, reset on a successful welcome
 * - `room.resume` with last seq / last chat id on every (re)connect
 * - gap detection on room events → re-resume
 * - app-level ping/pong liveness; online/offline/visibility handling
 * - idempotent retries of actions / chat (same action_id / client_msg_id)
 */
export class CasperSocket {
  private ws: WebSocketLike | null = null;
  private target: SocketTarget = { kind: 'none' };
  private started = false;
  private status: ConnectionStatus = { phase: 'idle', attempt: 0, retryAt: null, everConnected: false };
  private statusListeners = new Set<Listener<ConnectionStatus>>();
  private messageListeners = new Set<Listener<ServerMessage>>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private clientSeq = 0;
  private lastSeq: number | undefined;
  private welcomed = false;
  private resumeInFlight = false;
  private pending = new Map<string, PendingOp>();
  private seqToOp = new Map<number, string>();
  private resumeSeqs = new Set<number>();
  private disposeEnv: (() => void) | null = null;
  private failedBeforeWelcome = 0;
  /** Bumped by every connect/detach so a late ticket response cannot open a stale socket. */
  private connectGen = 0;
  private readonly opts: Required<Pick<SocketOptions, 'pingIntervalMs' | 'pongTimeoutMs' | 'pendingTtlMs'>> & SocketOptions;

  constructor(opts: SocketOptions) {
    this.opts = { pingIntervalMs: 20_000, pongTimeoutMs: 10_000, pendingTtlMs: 45_000, ...opts };
  }

  // ---- public API ---------------------------------------------------------

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getLastSeq(): number | undefined {
    return this.lastSeq;
  }

  onStatus(fn: Listener<ConnectionStatus>): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  onMessage(fn: Listener<ServerMessage>): () => void {
    this.messageListeners.add(fn);
    return () => this.messageListeners.delete(fn);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.attachEnvironment();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setStatus({ phase: 'offline' });
      return;
    }
    this.connect();
  }

  stop(): void {
    this.started = false;
    this.disposeEnv?.();
    this.disposeEnv = null;
    this.clearTimers();
    this.detach(true);
    for (const op of [...this.pending.values()]) this.failOp(op, new ActionRejected('closed', 'Connection closed'));
    this.setStatus({ phase: 'idle', retryAt: null });
  }

  /** Switch what this connection follows (lobby list or a room). */
  setTarget(target: SocketTarget): void {
    const same = JSON.stringify(target) === JSON.stringify(this.target);
    if (!same) {
      this.target = target;
      this.lastSeq = undefined;
    }
    if (this.isOpen() && this.welcomed && !same) this.attachTarget();
  }

  /** Send a game action. Resolves on ack (applied or duplicate); retries across reconnects with the same id. */
  sendAction(action: Action, actionId: string = newId()): Promise<AckResult> {
    return this.enqueue(actionId, 'game.action', { action_id: actionId, action });
  }

  /** Send a chat message; `clientMsgId` makes retries duplicate-safe. */
  sendChat(body: string, clientMsgId: string = newId()): Promise<AckResult> {
    return this.enqueue(clientMsgId, 'chat.send', { client_msg_id: clientMsgId, body });
  }

  /** Fire-and-forget frame (resign etc.). */
  sendRaw(type: string, payload: Record<string, unknown> = {}): number | null {
    if (!this.isOpen() || !this.welcomed) return null;
    return this.write(type, payload);
  }

  pendingCount(): number {
    return this.pending.size;
  }

  /** Force a reconnect now (user pressed "retry" / app came back to foreground). */
  reconnectNow(): void {
    if (!this.started) return;
    this.clearRetry();
    if (this.isOpen() && this.welcomed) return;
    this.detach(true);
    this.connect();
  }

  // ---- connecting ---------------------------------------------------------

  private isOpen(): boolean {
    return !!this.ws && this.ws.readyState === OPEN;
  }

  private connect(): void {
    if (!this.started) return;
    this.clearRetry();
    this.setStatus({
      phase: this.status.everConnected || this.status.attempt > 0 ? 'reconnecting' : 'connecting',
      retryAt: null,
    });
    const gen = ++this.connectGen;
    const { fetchTicket } = this.opts;
    if (!fetchTicket) {
      this.open(gen, '');
      return;
    }
    fetchTicket().then(
      (ticket) => this.open(gen, ticket),
      (err: unknown) => {
        if (gen !== this.connectGen || !this.started) return;
        const status = (err as { status?: number } | null)?.status;
        if (status === 401 || status === 403) {
          this.clearRetry();
          this.setStatus({ phase: 'fatal', fatal: status === 401 ? 'unauthorized' : 'forbidden', retryAt: null });
          return;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          this.setStatus({ phase: 'offline', retryAt: null });
          return;
        }
        this.scheduleRetry();
      },
    );
  }

  private open(gen: number, ticket: string): void {
    if (gen !== this.connectGen || !this.started) return;
    let ws: WebSocketLike;
    try {
      ws = this.opts.createSocket(this.opts.url(ticket));
    } catch {
      this.scheduleRetry();
      return;
    }
    this.ws = ws;
    this.welcomed = false;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.setStatus({ phase: 'syncing' });
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.handleFrame(ev.data);
    };
    ws.onerror = () => {
      /* followed by onclose */
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.handleClosed(ev?.code);
    };
  }

  private detach(closeSocket: boolean): void {
    this.connectGen++;
    const ws = this.ws;
    this.ws = null;
    this.welcomed = false;
    this.resumeInFlight = false;
    this.stopHeartbeat();
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      if (closeSocket) {
        try {
          ws.close(1000, 'client');
        } catch {
          /* ignore */
        }
      }
    }
  }

  private handleClosed(code?: number): void {
    const hadWelcome = this.welcomed;
    this.detach(false);
    if (!this.started) return;
    // 4003: the host removed us from the room. Reconnecting would only hit not_a_member.
    // The close frame is the only signal we depend on: synthesize the kicked state ourselves.
    if (code === 4003) {
      this.clearRetry();
      this.emitRoomEnded('room.kicked');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setStatus({ phase: 'offline', retryAt: null });
      return;
    }
    if (!hadWelcome) {
      this.failedBeforeWelcome += 1;
      // Browsers hide handshake HTTP status; probe REST to tell "not logged in" from "network".
      if (this.opts.probeAuth && this.failedBeforeWelcome >= 2) {
        void this.opts.probeAuth().then((r) => {
          if (!this.started || this.ws) return;
          if (r === 'unauthorized' || r === 'forbidden') {
            this.clearRetry();
            this.setStatus({ phase: 'fatal', fatal: r, retryAt: null });
          }
        });
      }
    }
    // 1008 = rate limit / revoked session: back off harder. 1012 (resync) and 1013 (too slow) reconnect normally.
    this.scheduleRetry(code === 1008 ? RATE_LIMIT_BACKOFF_MS : 0);
  }

  private scheduleRetry(minDelayMs = 0): void {
    if (!this.started || this.status.phase === 'fatal') return;
    const attempt = this.status.attempt;
    const delay = Math.max(minDelayMs, backoffDelay(attempt, this.opts.random ?? Math.random));
    const now = (this.opts.now ?? Date.now)();
    this.setStatus({ phase: 'reconnecting', attempt: attempt + 1, retryAt: now + delay });
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private clearTimers(): void {
    this.clearRetry();
    this.stopHeartbeat();
  }

  // ---- frames -------------------------------------------------------------

  private write(type: string, payload: Record<string, unknown>): number {
    const seq = ++this.clientSeq;
    const env: Envelope = { v: 1, type, seq, payload };
    this.ws!.send(JSON.stringify(env));
    return seq;
  }

  private handleFrame(data: unknown): void {
    if (typeof data !== 'string') return;
    let msg: ServerMessage;
    try {
      msg = JSON.parse(data) as ServerMessage;
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    // any inbound frame proves liveness
    this.clearPongTimer();

    switch (msg.type) {
      case 'welcome':
        this.onWelcome(msg.payload);
        break;
      case 'pong':
        return;
      case 'ack':
        this.onAck(msg.payload);
        return;
      case 'error':
        this.onError(msg.payload);
        break;
      case 'room.snapshot':
        this.resumeInFlight = false;
        this.lastSeq = msg.seq;
        this.onSynced();
        break;
      default:
        if (ROOM_EVENT_TYPES.has(msg.type) && this.target.kind === 'room') {
          if (this.lastSeq !== undefined) {
            if (msg.seq <= this.lastSeq) return; // stale duplicate
            if (msg.seq > this.lastSeq + 1) {
              this.lastSeq = msg.seq;
              this.emit(msg);
              this.requestResume();
              return;
            }
          }
          this.lastSeq = msg.seq;
        }
        if (msg.type === 'lobby.snapshot') this.onSynced();
    }
    this.emit(msg);
  }

  /** Tell the store the room is over for us, without relying on a server frame having arrived. */
  private emitRoomEnded(type: 'room.kicked' | 'room.left'): void {
    if (this.target.kind !== 'room') return;
    const room_id = this.target.roomId;
    this.emit(
      (type === 'room.kicked'
        ? { v: 1, type, seq: 0, payload: { room_id, reason: 'kicked_by_host' } }
        : { v: 1, type, seq: 0, payload: { room_id } }) as ServerMessage,
    );
  }

  private emit(msg: ServerMessage): void {
    for (const fn of [...this.messageListeners]) fn(msg);
  }

  private onWelcome(p: WelcomePayload): void {
    this.welcomed = true;
    this.failedBeforeWelcome = 0;
    this.startHeartbeat(Math.min(this.opts.pingIntervalMs, Math.max(5_000, Math.floor(p.idle_timeout_ms / 2))));
    this.attachTarget();
    if (this.target.kind === 'none') this.onSynced();
  }

  private attachTarget(): void {
    if (!this.isOpen()) return;
    if (this.target.kind === 'lobby') {
      this.write('lobby.subscribe', {});
    } else if (this.target.kind === 'room') {
      this.sendResume();
    }
  }

  private sendResume(): void {
    if (this.target.kind !== 'room' || !this.isOpen()) return;
    const payload: Record<string, unknown> = { room_id: this.target.roomId };
    if (this.lastSeq !== undefined) payload.last_seq = this.lastSeq;
    const chatId = this.opts.getLastChatId?.();
    if (chatId !== undefined) payload.last_chat_id = chatId;
    this.resumeInFlight = true;
    this.resumeSeqs.add(this.write('room.resume', payload));
  }

  private requestResume(): void {
    if (this.resumeInFlight) return;
    this.sendResume();
  }

  /** Handshake finished (snapshot applied): flip to connected and replay unacked ops. */
  private onSynced(): void {
    this.setStatus({ phase: 'connected', attempt: 0, retryAt: null, everConnected: true });
    this.flushPending();
  }

  private onAck(p: AckPayload): void {
    const opId = this.seqToOp.get(p.reply_to);
    if (!opId) return;
    this.seqToOp.delete(p.reply_to);
    const op = this.pending.get(opId);
    if (!op) return;
    this.finishOp(op);
    op.resolve({ status: p.status, version: p.version });
  }

  private onError(p: WsErrorPayload): void {
    if (p.code === 'session_invalid') {
      // the server revokes the session and closes with 1008: do not reconnect, ask the user to log in again
      this.resumeSeqs.delete(p.reply_to);
      this.resumeInFlight = false;
      this.clearRetry();
      this.setStatus({ phase: 'fatal', fatal: 'unauthorized', retryAt: null });
      return;
    }
    if (this.resumeSeqs.delete(p.reply_to)) {
      this.resumeInFlight = false;
      // Resume refused for good: kicked while offline / not a member any more. Do not retry.
      if (p.code === 'kicked_from_room') this.emitRoomEnded('room.kicked');
      else if (p.code === 'not_a_member') this.emitRoomEnded('room.left');
      return;
    }
    const opId = this.seqToOp.get(p.reply_to);
    if (!opId) return;
    this.seqToOp.delete(p.reply_to);
    const op = this.pending.get(opId);
    if (!op) return;
    if (TERMINAL_CODES.has(p.code)) {
      this.failOp(op, new ActionRejected(p.code, p.message, p.details));
    }
    // other codes (e.g. not_in_room, internal) stay queued and are retried after the next resume
  }

  // ---- idempotent queue ---------------------------------------------------

  private enqueue(id: string, type: PendingOp['type'], payload: Record<string, unknown>): Promise<AckResult> {
    const existing = this.pending.get(id);
    if (existing) {
      return new Promise((resolve, reject) => {
        const { resolve: r0, reject: j0 } = existing;
        existing.resolve = (v) => (r0(v), resolve(v));
        existing.reject = (e) => (j0(e), reject(e));
      });
    }
    return new Promise<AckResult>((resolve, reject) => {
      const op: PendingOp = { id, type, payload, createdAt: (this.opts.now ?? Date.now)(), lastSeq: null, resolve, reject };
      op.ttlTimer = setTimeout(() => this.failOp(op, new ActionRejected('timeout', 'No connection — action not sent')), this.opts.pendingTtlMs);
      this.pending.set(id, op);
      if (this.isOpen() && this.welcomed && this.status.phase === 'connected') this.sendOp(op);
    });
  }

  private sendOp(op: PendingOp): void {
    if (!this.isOpen()) return;
    if (op.lastSeq !== null) this.seqToOp.delete(op.lastSeq);
    op.lastSeq = this.write(op.type, op.payload);
    this.seqToOp.set(op.lastSeq, op.id);
  }

  private flushPending(): void {
    for (const op of this.pending.values()) this.sendOp(op);
  }

  private finishOp(op: PendingOp): void {
    if (op.ttlTimer) clearTimeout(op.ttlTimer);
    this.pending.delete(op.id);
    if (op.lastSeq !== null) this.seqToOp.delete(op.lastSeq);
  }

  private failOp(op: PendingOp, err: Error): void {
    this.finishOp(op);
    op.reject(err);
  }

  // ---- heartbeat ----------------------------------------------------------

  private startHeartbeat(intervalMs: number): void {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => this.ping(this.opts.pongTimeoutMs), intervalMs);
  }

  private stopHeartbeat(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.clearPongTimer();
  }

  private clearPongTimer(): void {
    if (this.pongTimer) clearTimeout(this.pongTimer);
    this.pongTimer = null;
  }

  private ping(timeoutMs: number): void {
    if (!this.isOpen() || !this.welcomed) return;
    try {
      this.write('ping', { t: (this.opts.now ?? Date.now)() });
    } catch {
      this.handleClosed();
      return;
    }
    this.clearPongTimer();
    this.pongTimer = setTimeout(() => {
      this.pongTimer = null;
      // Dead connection: abandon this socket right away and reconnect.
      const ws = this.ws;
      this.detach(false);
      try {
        ws?.close(4000, 'heartbeat');
      } catch {
        /* ignore */
      }
      this.setStatus({ phase: 'reconnecting' });
      this.scheduleRetry();
    }, timeoutMs);
  }

  // ---- environment (online/offline, tab visibility) ------------------------

  private attachEnvironment(): void {
    if (typeof window === 'undefined') return;
    const onOffline = () => {
      this.clearRetry();
      this.detach(true);
      this.setStatus({ phase: 'offline', retryAt: null });
    };
    const onOnline = () => {
      if (!this.started) return;
      this.setStatus({ attempt: 0 });
      this.reconnectNow();
    };
    const onVisible = () => {
      if (!this.started) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (this.isOpen() && this.welcomed) {
        // Phones suspend sockets silently: verify with a short-fuse ping.
        this.ping(3_000);
      } else if (this.status.phase !== 'fatal') {
        this.setStatus({ attempt: 0 });
        this.reconnectNow();
      }
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onVisible);
    window.addEventListener('focus', onVisible);
    this.disposeEnv = () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }

  private setStatus(patch: Partial<ConnectionStatus>): void {
    const next = { ...this.status, ...patch };
    if (
      next.phase === this.status.phase &&
      next.attempt === this.status.attempt &&
      next.retryAt === this.status.retryAt &&
      next.fatal === this.status.fatal &&
      next.everConnected === this.status.everConnected
    )
      return;
    this.status = next;
    for (const fn of [...this.statusListeners]) fn(next);
  }
}
