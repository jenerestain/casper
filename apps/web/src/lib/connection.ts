import { api, ApiError, type ApiClient } from './api';
import { getConfig, wsUrl } from './config';
import { newId, type Action, type RoomDetail } from './protocol';
import { rememberRoom } from './storage';
import { CasperSocket, type AckResult, type AuthProbe, type ConnectionStatus, type SocketTarget, type WebSocketLike } from './socket';
import { Store, lastChatId } from './store';

export interface ConnectionDeps {
  api?: ApiClient;
  createSocket?: (url: string) => WebSocketLike;
  url?: (ticket: string) => string;
}

/** Glues REST + socket + store for one page. One instance per page load (MPA). */
export class Connection {
  readonly store = new Store();
  readonly socket: CasperSocket;
  private readonly api: ApiClient;
  private statusListeners = new Set<() => void>();

  constructor(deps: ConnectionDeps = {}) {
    this.api = deps.api ?? api;
    const probeAuth: AuthProbe = async () => {
      try {
        await this.api.me();
        return 'ok';
      } catch (e) {
        if (e instanceof ApiError) {
          if (e.status === 401) return 'unauthorized';
          if (e.status === 403) return 'forbidden';
        }
        return 'unknown';
      }
    };
    this.socket = new CasperSocket({
      url: deps.url ?? ((ticket) => wsUrl(ticket, getConfig())),
      fetchTicket: async () => (await this.api.wsTicket()).ticket,
      createSocket: deps.createSocket ?? ((u) => new WebSocket(u) as unknown as WebSocketLike),
      getLastChatId: () => lastChatId(this.store.getState()),
      probeAuth,
    });
    this.socket.onMessage((m) => this.store.dispatch(m));
    this.socket.onStatus(() => this.statusListeners.forEach((f) => f()));
  }

  getStatus = (): ConnectionStatus => this.socket.getStatus();

  subscribeStatus = (fn: () => void): (() => void) => {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  };

  /** Authenticate (REST) then open the socket. Throws ApiError(401) when not logged in. */
  async start(target: SocketTarget): Promise<void> {
    const me = await this.api.me();
    this.store.dispatch({ kind: 'local/me', me });
    this.socket.setTarget(target);
    this.socket.start();
  }

  watchRoom(room: RoomDetail): void {
    this.store.dispatch({ kind: 'local/room', room });
    rememberRoom(room.id);
    this.socket.setTarget({ kind: 'room', roomId: room.id });
  }

  watchLobby(): void {
    this.socket.setTarget({ kind: 'lobby' });
  }

  stop(): void {
    this.socket.stop();
  }

  sendAction(action: Action, actionId: string = newId()): Promise<AckResult> {
    return this.socket.sendAction(action, actionId);
  }

  async sendChat(body: string): Promise<void> {
    const id = newId();
    this.store.dispatch({ kind: 'local/chat_pending', item: { client_msg_id: id, body } });
    try {
      await this.socket.sendChat(body, id);
    } catch (e) {
      this.store.dispatch({ kind: 'local/chat_failed', client_msg_id: id });
      throw e;
    }
  }
}
