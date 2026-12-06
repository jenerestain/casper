import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionRejected, CasperSocket, type WebSocketLike } from './socket';
import type { Envelope } from './protocol';

class FakeWS implements WebSocketLike {
  static instances: FakeWS[] = [];
  readyState = 0;
  onopen: WebSocketLike['onopen'] = null;
  onmessage: WebSocketLike['onmessage'] = null;
  onclose: WebSocketLike['onclose'] = null;
  onerror: WebSocketLike['onerror'] = null;
  sent: Envelope[] = [];
  constructor(public url: string) {
    FakeWS.instances.push(this);
  }
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  close() {
    this.readyState = 3;
  }
  // test helpers
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  recv(type: string, payload: unknown = {}, seq = 0) {
    this.onmessage?.({ data: JSON.stringify({ v: 1, type, seq, payload }) });
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  types() {
    return this.sent.map((s) => s.type);
  }
}

const welcome = { protocol: 1, conn_id: 'c', user: { id: 'u1' }, heartbeat_ms: 15000, idle_timeout_ms: 45000, reconnect_grace_ms: 60000, abandon_after_ms: 300000, server_time: '' };
const snapshot = (seq: number) => ({ room: { id: 'r1' }, game: null, chat: [], presence: [], resumed_from_seq: seq, you: 'u1' });
const made: CasperSocket[] = [];
const last = () => FakeWS.instances[FakeWS.instances.length - 1]!;

function make(extra: Partial<ConstructorParameters<typeof CasperSocket>[0]> = {}) {
  let chatId: number | undefined;
  const s = new CasperSocket({
    url: () => 'ws://x/api/ws',
    createSocket: (u) => new FakeWS(u),
    random: () => 1, // no jitter => 500, 1000, 2000 …
    getLastChatId: () => chatId,
    ...extra,
  });
  made.push(s);
  return { s, setChat: (n: number) => (chatId = n) };
}

async function connectRoom(s: CasperSocket) {
  s.setTarget({ kind: 'room', roomId: 'r1' });
  s.start();
  const ws = last();
  ws.open();
  ws.recv('welcome', welcome);
  ws.recv('room.snapshot', snapshot(5), 5);
  return ws;
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeWS.instances = [];
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});
afterEach(() => {
  made.splice(0).forEach((s) => s.stop());
  vi.useRealTimers();
});

describe('CasperSocket kicked / removed', () => {
  const resumeError = (code: string, ws: FakeWS) => ws.recv('error', { code, message: '', reply_to: ws.sent[0]!.seq });
  async function resumeRefused(code: string) {
    const { s } = make();
    const seen: string[] = [];
    s.onMessage((m) => seen.push(m.type));
    s.setTarget({ kind: 'room', roomId: 'r1' });
    s.start();
    const ws = last();
    ws.open();
    ws.recv('welcome', welcome);
    resumeError(code, ws);
    return seen;
  }
  it('close code 4003 synthesizes room.kicked without any frame, and never reconnects', async () => {
    const { s } = make();
    const seen: string[] = [];
    const ws = await connectRoom(s);
    s.onMessage((m) => seen.push(m.type));
    ws.drop(4003);
    expect(seen).toEqual(['room.kicked']);
    vi.advanceTimersByTime(60_000);
    expect(FakeWS.instances).toHaveLength(1);
  });
  it('resume refused with kicked_from_room ends as kicked', async () => {
    expect(await resumeRefused('kicked_from_room')).toContain('room.kicked');
  });
  it('resume refused with not_a_member ends as left', async () => {
    const seen = await resumeRefused('not_a_member');
    expect(seen).toContain('room.left');
    expect(seen).not.toContain('room.kicked');
  });
  it('kicked_from_room is a terminal op error', async () => {
    const { s } = make();
    const ws = await connectRoom(s);
    const p = s.sendChat('hello');
    const sent = ws.sent[ws.sent.length - 1]!;
    ws.recv('error', { code: 'kicked_from_room', message: 'x', reply_to: sent.seq });
    await expect(p).rejects.toBeInstanceOf(ActionRejected);
  });
});

describe('CasperSocket', () => {
  it('resumes the room after welcome and becomes connected on snapshot', async () => {
    const { s } = make();
    const ws = await connectRoom(s);
    expect(ws.sent[0]).toMatchObject({ type: 'room.resume', payload: { room_id: 'r1' } });
    expect(ws.sent[0]!.payload).not.toHaveProperty('last_seq');
    expect(s.getStatus().phase).toBe('connected');
    expect(s.getLastSeq()).toBe(5);
  });

  it('reconnects with exponential backoff, resets after welcome, and resumes with last seq + chat id', async () => {
    const { s, setChat } = make();
    const ws1 = await connectRoom(s);
    ws1.recv('presence', { user_id: 'u2', state: 'connected' }, 6);
    setChat(42);

    ws1.drop();
    expect(s.getStatus()).toMatchObject({ phase: 'reconnecting', attempt: 1 });
    expect(FakeWS.instances).toHaveLength(1);
    vi.advanceTimersByTime(499);
    expect(FakeWS.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeWS.instances).toHaveLength(2);

    // second failure: delay doubles
    last().drop();
    vi.advanceTimersByTime(999);
    expect(FakeWS.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeWS.instances).toHaveLength(3);

    const ws3 = last();
    ws3.open();
    ws3.recv('welcome', welcome);
    expect(ws3.sent[0]).toMatchObject({ type: 'room.resume', payload: { room_id: 'r1', last_seq: 6, last_chat_id: 42 } });
    ws3.recv('room.snapshot', snapshot(9), 9);
    expect(s.getStatus()).toMatchObject({ phase: 'connected', attempt: 0 });
    expect(s.getLastSeq()).toBe(9); // snapshot always replaces last_seq
  });

  it('caps the backoff at 10 seconds', () => {
    const { s } = make();
    s.start();
    for (let i = 0; i < 12; i++) {
      last().drop();
      vi.advanceTimersByTime(10_000);
    }
    const before = FakeWS.instances.length;
    last().drop();
    vi.advanceTimersByTime(9_999);
    expect(FakeWS.instances).toHaveLength(before);
    vi.advanceTimersByTime(1);
    expect(FakeWS.instances).toHaveLength(before + 1);
  });

  it('re-resumes when a room event skips a sequence number', async () => {
    const { s } = make();
    const ws = await connectRoom(s);
    ws.sent.length = 0;
    ws.recv('presence', { user_id: 'u2', state: 'connected' }, 6);
    expect(ws.sent).toHaveLength(0);
    ws.recv('presence', { user_id: 'u2', state: 'away' }, 9); // 7,8 missed
    expect(ws.types()).toEqual(['room.resume']);
    expect(ws.sent[0]!.payload).toMatchObject({ last_seq: 9 });
  });

  it('ignores stale duplicate room events', async () => {
    const { s } = make();
    const ws = await connectRoom(s);
    const got: string[] = [];
    s.onMessage((m) => got.push(`${m.type}:${m.seq}`));
    ws.recv('chat.message', { message: { id: 1 } }, 5);
    ws.recv('chat.message', { message: { id: 2 } }, 6);
    expect(got).toEqual(['chat.message:6']);
  });

  it('retries unacked actions after reconnect with the SAME action_id, and resolves on duplicate ack', async () => {
    const { s } = make();
    const ws1 = await connectRoom(s);
    const p = s.sendAction({ type: 'take_two_same', color: 'red' }, 'act-1');
    p.catch(() => {});
    const first = ws1.sent.find((m) => m.type === 'game.action')!;
    expect(first.payload).toMatchObject({ action_id: 'act-1' });

    ws1.drop(); // no ack received
    vi.advanceTimersByTime(500);
    const ws2 = last();
    ws2.open();
    ws2.recv('welcome', welcome);
    expect(ws2.types()).toEqual(['room.resume']); // not before the snapshot
    ws2.recv('room.snapshot', snapshot(7), 7);
    const resent = ws2.sent.find((m) => m.type === 'game.action')!;
    expect(resent.payload).toMatchObject({ action_id: 'act-1', action: { type: 'take_two_same', color: 'red' } });

    ws2.recv('ack', { reply_to: resent.seq, status: 'duplicate', version: 3 });
    await expect(p).resolves.toEqual({ status: 'duplicate', version: 3 });
    expect(s.pendingCount()).toBe(0);
  });

  it('drops an action on terminal errors but keeps it on transient ones', async () => {
    const { s } = make();
    const ws = await connectRoom(s);
    const p1 = s.sendAction({ type: 'pass' }, 'a1');
    const p2 = s.sendAction({ type: 'pass' }, 'a2');
    p2.catch(() => {});
    const [m1, m2] = ws.sent.filter((m) => m.type === 'game.action');
    ws.recv('error', { reply_to: m1!.seq, code: 'illegal_action', message: 'x', details: { reason: 'cannot_afford' } });
    await expect(p1).rejects.toBeInstanceOf(ActionRejected);
    ws.recv('error', { reply_to: m2!.seq, code: 'not_in_room', message: 'resume first' });
    expect(s.pendingCount()).toBe(1);
  });

  it('queues actions sent while offline and rejects them after the TTL', async () => {
    const { s } = make({ pendingTtlMs: 5000 });
    s.start();
    const p = s.sendAction({ type: 'pass' }, 'late');
    const caught = p.catch((e) => e);
    vi.advanceTimersByTime(5000);
    expect(await caught).toMatchObject({ code: 'timeout' });
    expect(s.pendingCount()).toBe(0);
  });

  it('sends chat idempotently (client_msg_id reused on retry)', async () => {
    const { s } = make();
    const ws1 = await connectRoom(s);
    s.sendChat('hi', 'm-1').catch(() => {});
    ws1.drop();
    vi.advanceTimersByTime(500);
    const ws2 = last();
    ws2.open();
    ws2.recv('welcome', welcome);
    ws2.recv('room.snapshot', snapshot(1), 1);
    expect(ws2.sent.filter((m) => m.type === 'chat.send').map((m) => m.payload)).toEqual([{ client_msg_id: 'm-1', body: 'hi' }]);
  });

  it('treats a missing pong as a dead connection and reconnects', async () => {
    const { s } = make({ pingIntervalMs: 20_000, pongTimeoutMs: 10_000 });
    const ws = await connectRoom(s);
    vi.advanceTimersByTime(20_000);
    expect(ws.types()).toContain('ping');
    expect(s.getStatus().phase).toBe('connected');
    vi.advanceTimersByTime(10_000);
    expect(s.getStatus().phase).toBe('reconnecting');
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances).toHaveLength(2);
  });

  it('a pong keeps the connection alive', async () => {
    const { s } = make();
    const ws = await connectRoom(s);
    vi.advanceTimersByTime(20_000);
    ws.recv('pong', { server_time: '' });
    vi.advanceTimersByTime(15_000);
    expect(s.getStatus().phase).toBe('connected');
    expect(FakeWS.instances).toHaveLength(1);
  });

  it('pauses while the browser is offline and reconnects immediately when it comes back', async () => {
    const { s } = make();
    const ws = await connectRoom(s);
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    window.dispatchEvent(new Event('offline'));
    expect(s.getStatus().phase).toBe('offline');
    vi.advanceTimersByTime(60_000);
    expect(FakeWS.instances).toHaveLength(1); // no retry storm while offline
    expect(ws.readyState).toBe(3);

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    window.dispatchEvent(new Event('online'));
    expect(FakeWS.instances).toHaveLength(2);
    expect(s.getStatus().attempt).toBe(0);
  });

  it('on tab becoming visible with a silent dead socket, pings and reconnects after 3s', async () => {
    const { s } = make();
    const ws = await connectRoom(s);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(ws.types()).toContain('ping');
    vi.advanceTimersByTime(3000);
    expect(s.getStatus().phase).toBe('reconnecting');
  });

  it('goes fatal when repeated handshake failures are caused by a missing session', async () => {
    const probeAuth = vi.fn().mockResolvedValue('unauthorized');
    const { s } = make({ probeAuth });
    s.start();
    last().drop();
    vi.advanceTimersByTime(500);
    last().drop();
    await vi.advanceTimersByTimeAsync(0);
    expect(probeAuth).toHaveBeenCalledTimes(1);
    expect(s.getStatus()).toMatchObject({ phase: 'fatal', fatal: 'unauthorized' });
    vi.advanceTimersByTime(60_000);
    expect(FakeWS.instances).toHaveLength(2);
  });

  it('backs off at least 5 s after a 1008 close, but reconnects promptly after 1012/1013', async () => {
    const { s } = make();
    const ws1 = await connectRoom(s);
    ws1.drop(1012);
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances).toHaveLength(2);
    const ws2 = last();
    ws2.open();
    ws2.recv('welcome', welcome);
    ws2.recv('room.snapshot', snapshot(6), 6);
    ws2.drop(1008);
    vi.advanceTimersByTime(4999);
    expect(FakeWS.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeWS.instances).toHaveLength(3);
    const ws3 = last();
    ws3.open();
    ws3.recv('welcome', welcome);
    ws3.recv('room.snapshot', snapshot(7), 7);
    ws3.drop(1013);
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances).toHaveLength(4);
  });

  it('treats error session_invalid as an auth failure (no reconnect)', async () => {
    const { s } = make();
    const ws = await connectRoom(s);
    ws.recv('error', { reply_to: 1, code: 'session_invalid', message: 'revoked' });
    ws.drop(1008);
    expect(s.getStatus()).toMatchObject({ phase: 'fatal', fatal: 'unauthorized' });
    vi.advanceTimersByTime(60_000);
    expect(FakeWS.instances).toHaveLength(1);
  });
});

describe('CasperSocket tickets', () => {
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  function makeTicketed(fetchTicket: () => Promise<string>) {
    return make({ url: (t: string) => `ws://x/api/ws?ticket=${t}`, fetchTicket });
  }

  it('fetches a fresh ticket before every connect and reconnect; the URL carries only the ticket', async () => {
    let n = 0;
    const fetchTicket = vi.fn(async () => `t${++n}`);
    const { s } = makeTicketed(fetchTicket);
    s.setTarget({ kind: 'lobby' });
    s.start();
    expect(FakeWS.instances).toHaveLength(0); // nothing opens before the ticket arrives
    await flush();
    expect(FakeWS.instances.map((w) => w.url)).toEqual(['ws://x/api/ws?ticket=t1']);
    const ws = last();
    ws.open();
    ws.recv('welcome', welcome);
    ws.drop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchTicket).toHaveBeenCalledTimes(2);
    expect(FakeWS.instances.map((w) => w.url)).toEqual(['ws://x/api/ws?ticket=t1', 'ws://x/api/ws?ticket=t2']);
    for (const w of FakeWS.instances) expect(w.url).not.toMatch(/api_key/);
  });

  it('a 401 on the ticket request is fatal (auth banner) and does not retry', async () => {
    const fetchTicket = vi.fn(() => Promise.reject(Object.assign(new Error('no'), { status: 401 })));
    const { s } = makeTicketed(fetchTicket);
    s.start();
    await flush();
    expect(s.getStatus().phase).toBe('fatal');
    expect(s.getStatus().fatal).toBe('unauthorized');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchTicket).toHaveBeenCalledTimes(1);
    expect(FakeWS.instances).toHaveLength(0);
  });

  it('a network failure on the ticket request backs off and retries with the normal schedule', async () => {
    let calls = 0;
    const fetchTicket = vi.fn(async () => {
      if (++calls < 3) throw Object.assign(new Error('net'), { status: 0 });
      return 'ok';
    });
    const { s } = makeTicketed(fetchTicket);
    s.start();
    await flush();
    expect(s.getStatus()).toMatchObject({ phase: 'reconnecting', attempt: 1 });
    await vi.advanceTimersByTimeAsync(500); // first backoff step (random=1 → 500 ms)
    expect(fetchTicket).toHaveBeenCalledTimes(2);
    expect(s.getStatus().attempt).toBe(2);
    await vi.advanceTimersByTimeAsync(1000); // second step
    expect(fetchTicket).toHaveBeenCalledTimes(3);
    expect(FakeWS.instances.map((w) => w.url)).toEqual(['ws://x/api/ws?ticket=ok']);
  });

  it('a ticket that arrives after stop() does not open a socket', async () => {
    let resolve!: (t: string) => void;
    const { s } = makeTicketed(() => new Promise<string>((r) => (resolve = r)));
    s.start();
    s.stop();
    resolve('late');
    await flush();
    expect(FakeWS.instances).toHaveLength(0);
  });
});
