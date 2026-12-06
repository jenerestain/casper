import type {
  ChatMessage,
  GameState,
  LivePresence,
  Profile,
  RoomDetail,
  RoomSummary,
  ServerMessage,
} from './protocol';

export const MAX_CHAT = 300;

export interface PendingChat {
  client_msg_id: string;
  body: string;
  failed?: boolean;
}

export interface ClientState {
  me: Profile | null;
  room: RoomDetail | null;
  game: GameState | null;
  chat: ChatMessage[];
  pendingChat: PendingChat[];
  presence: Record<string, LivePresence>;
  /** true once a room.snapshot has been applied since the page loaded */
  synced: boolean;
  /** the server told us we are no longer in this room */
  ended: 'left' | 'closed' | 'kicked' | null;
  lobby: RoomSummary[] | null;
  /** counts unread chat messages from others while the chat is closed */
  unread: number;
  /** last event batch, for animation: version it belongs to */
  lastEvents: { version: number; events: GameState['events']; reason: GameState['reason'] } | null;
  /** the server's disconnect policy, from `welcome` (shown in the rules text) */
  limits: { reconnectGraceMs: number; abandonAfterMs: number } | null;
}

export const initialState: ClientState = {
  me: null,
  room: null,
  game: null,
  chat: [],
  pendingChat: [],
  presence: {},
  synced: false,
  ended: null,
  lobby: null,
  unread: 0,
  lastEvents: null,
  limits: null,
};

export type LocalAction =
  | { kind: 'local/me'; me: Profile }
  | { kind: 'local/chat_pending'; item: PendingChat }
  | { kind: 'local/chat_failed'; client_msg_id: string }
  | { kind: 'local/chat_dismiss'; client_msg_id: string }
  | { kind: 'local/room'; room: RoomDetail }
  | { kind: 'local/reset_room' }
  | { kind: 'local/read' }
  | { kind: 'local/lobby'; rooms: RoomSummary[] };

export type StoreAction = ServerMessage | LocalAction;

export function mergeChat(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  if (incoming.length === 0) return existing;
  const byId = new Map<number, ChatMessage>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  const merged = [...byId.values()].sort((a, b) => a.id - b.id);
  return merged.length > MAX_CHAT ? merged.slice(merged.length - MAX_CHAT) : merged;
}

export function lastChatId(state: Pick<ClientState, 'chat'>): number | undefined {
  const last = state.chat[state.chat.length - 1];
  return last?.id;
}

/** Apply `game.state` only if it is not older than what we have (idempotent). */
export function mergeGame(current: GameState | null, incoming: GameState): GameState {
  if (!current) return incoming;
  if (current.game_id !== incoming.game_id) return incoming;
  return incoming.version >= current.version ? incoming : current;
}

function dropConfirmed(pending: PendingChat[], msgs: ChatMessage[]): PendingChat[] {
  if (pending.length === 0) return pending;
  const ids = new Set(msgs.map((m) => m.client_msg_id).filter(Boolean));
  const next = pending.filter((p) => !ids.has(p.client_msg_id));
  return next.length === pending.length ? pending : next;
}

function isLocal(a: StoreAction): a is LocalAction {
  return 'kind' in a;
}

function reduceLocal(state: ClientState, a: LocalAction): ClientState {
  switch (a.kind) {
    case 'local/me':
      return { ...state, me: a.me };
    case 'local/chat_pending':
      if (state.pendingChat.some((p) => p.client_msg_id === a.item.client_msg_id)) return state;
      return { ...state, pendingChat: [...state.pendingChat, a.item] };
    case 'local/chat_failed':
      return {
        ...state,
        pendingChat: state.pendingChat.map((p) => (p.client_msg_id === a.client_msg_id ? { ...p, failed: true } : p)),
      };
    case 'local/chat_dismiss':
      return { ...state, pendingChat: state.pendingChat.filter((p) => p.client_msg_id !== a.client_msg_id) };
    case 'local/room':
      return { ...state, room: a.room, ended: null };
    case 'local/reset_room':
      return { ...initialState, me: state.me, lobby: state.lobby, limits: state.limits };
    case 'local/read':
      return state.unread === 0 ? state : { ...state, unread: 0 };
    case 'local/lobby':
      return { ...state, lobby: a.rooms };
  }
}

export function reduce(state: ClientState, action: StoreAction): ClientState {
  if (isLocal(action)) return reduceLocal(state, action);
  const msg = action;
  switch (msg.type) {
    case 'welcome':
      {
      const { reconnect_grace_ms: grace, abandon_after_ms: abandon } = msg.payload;
      const limits = typeof grace === 'number' && typeof abandon === 'number' ? { reconnectGraceMs: grace, abandonAfterMs: abandon } : state.limits;
      return { ...state, me: msg.payload.user, limits };
    }
    case 'lobby.snapshot':
      return { ...state, lobby: msg.payload.rooms };
    case 'lobby.room_upsert': {
      const rooms = state.lobby ?? [];
      const i = rooms.findIndex((r) => r.id === msg.payload.room.id);
      const next = i >= 0 ? rooms.map((r, j) => (j === i ? msg.payload.room : r)) : [msg.payload.room, ...rooms];
      return { ...state, lobby: next };
    }
    case 'lobby.room_removed':
      return state.lobby ? { ...state, lobby: state.lobby.filter((r) => r.id !== msg.payload.room_id) } : state;
    case 'room.snapshot': {
      const p = msg.payload;
      const presence: Record<string, LivePresence> = {};
      for (const e of p.presence) presence[e.user_id] = e.state;
      const chat = mergeChat(state.room?.id === p.room.id ? state.chat : [], p.chat);
      return {
        ...state,
        room: p.room,
        game: p.game ? (state.room?.id === p.room.id ? mergeGame(state.game, p.game) : p.game) : null,
        chat,
        pendingChat: dropConfirmed(state.pendingChat, p.chat),
        presence,
        synced: true,
        ended: null,
        lastEvents: state.lastEvents,
      };
    }
    case 'room.updated':
      return { ...state, room: msg.payload.room, ended: null };
    case 'room.left':
      return { ...state, ended: 'left' };
    case 'room.closed':
      return { ...state, ended: 'closed' };
    case 'room.kicked':
      return { ...state, ended: 'kicked' };
    case 'presence':
      return { ...state, presence: { ...state.presence, [msg.payload.user_id]: msg.payload.state } };
    case 'game.state': {
      const game = mergeGame(state.game, msg.payload);
      if (game === state.game) return state;
      return {
        ...state,
        game,
        lastEvents: { version: game.version, events: game.events, reason: game.reason },
      };
    }
    case 'chat.message': {
      const m = msg.payload.message;
      const chat = mergeChat(state.chat, [m]);
      const mine = state.me?.id === m.user_id;
      const isNew = chat !== state.chat && !state.chat.some((x) => x.id === m.id);
      return {
        ...state,
        chat,
        pendingChat: dropConfirmed(state.pendingChat, [m]),
        unread: isNew && !mine ? state.unread + 1 : state.unread,
      };
    }
    default:
      return state;
  }
}

export type Listener = () => void;

/** Tiny external store compatible with React's useSyncExternalStore. */
export class Store {
  private state: ClientState;
  private listeners = new Set<Listener>();

  constructor(initial: ClientState = initialState) {
    this.state = initial;
  }

  getState = (): ClientState => this.state;

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  dispatch = (action: StoreAction): void => {
    const next = reduce(this.state, action);
    if (next === this.state) return;
    this.state = next;
    for (const fn of [...this.listeners]) fn();
  };
}
