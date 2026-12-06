// Types mirroring docs/protocol.md and crates/rules (serde, snake_case tags).

export type Color = 'white' | 'blue' | 'green' | 'red' | 'black';
export type Gem = Color | 'gold';
export const COLORS: readonly Color[] = ['white', 'blue', 'green', 'red', 'black'] as const;
export const GEMS: readonly Gem[] = [...COLORS, 'gold'] as const;

export type Tokens = Record<Gem, number>;

export interface Card {
  id: number;
  tier: 1 | 2 | 3;
  bonus: Color;
  points: number;
  /** cost indexed by COLORS order [white, blue, green, red, black] */
  cost: [number, number, number, number, number];
}

export interface Noble {
  id: number;
  name: string;
  points: number;
  requirement: [number, number, number, number, number];
}

export interface ReservedView {
  tier: 1 | 2 | 3;
  card: Card | null;
}

export interface PublicPlayer {
  id: number;
  tokens: Tokens;
  purchased: Card[];
  reserved: ReservedView[];
  nobles: Noble[];
  prestige: number;
}

export type Phase =
  | { type: 'main' }
  | { type: 'discard' }
  | { type: 'choose_noble'; options: number[] }
  | { type: 'game_over' };

export interface PublicGameState {
  /** Public config only (the RNG seed is never sent; tolerate a full config from older servers). */
  config: { player_count: number; target_score: number };
  viewer: number | null;
  players: PublicPlayer[];
  bank: Tokens;
  deck_counts: [number, number, number];
  /** Face-up cards per tier; `null` marks an empty slot (deck exhausted). */
  board: [(Card | null)[], (Card | null)[], (Card | null)[]];
  nobles: Noble[];
  current: number;
  phase: Phase;
  final_round: boolean;
  turn_count: number;
  winners: number[];
}

export type Action =
  | { type: 'take_three_different'; colors: Color[] }
  | { type: 'take_two_same'; color: Color }
  | { type: 'reserve_visible'; card: number }
  | { type: 'reserve_deck'; tier: number }
  | { type: 'purchase_visible'; card: number }
  | { type: 'purchase_reserved'; card: number }
  | { type: 'discard_tokens'; tokens: Tokens }
  | { type: 'choose_noble'; noble: number }
  | { type: 'pass' };

export type RuleEvent = { type: string; [k: string]: unknown };

export interface Profile {
  id: string;
  username: string;
  display_name: string;
  /** picture version; 0 = none (show initials) */
  avatar_v: number;
  /** 1..8 when the picture is a preset (so it can be highlighted after a reload), else 0 */
  avatar_preset?: number;
  email?: string;
  created_at: string;
}

export type RoomStatus = 'lobby' | 'playing' | 'finished' | 'closed';
export type SeatPresence = 'present' | 'away' | 'forfeited';

export interface RoomSummary {
  id: string;
  name: string;
  host_id: string;
  host_name: string;
  max_players: number;
  player_count: number;
  status: RoomStatus;
  created_at: string;
}

export interface Member {
  user_id: string;
  username: string;
  display_name: string;
  avatar_v: number;
  seat: number | null;
  presence: SeatPresence;
  joined_at: string;
}

export interface RoomDetail {
  id: string;
  code: string;
  name: string;
  host_id: string;
  max_players: number;
  /** private rooms are not listed; joining needs the link or code */
  is_private: boolean;
  status: RoomStatus;
  game_id: string | null;
  created_at: string;
  updated_at: string;
  members: Member[];
}

export interface ChatMessage {
  id: number;
  room_id: string;
  user_id: string;
  username: string;
  display_name: string;
  avatar_v: number;
  body: string;
  client_msg_id: string | null;
  created_at: string;
}

export type LivePresence = 'connected' | 'disconnected' | 'away' | 'forfeited';

export interface GameState {
  game_id: string;
  version: number;
  status: 'playing' | 'finished' | 'abandoned';
  reason: 'started' | 'action' | 'auto_skip' | 'timeout_skip' | 'forfeit' | 'snapshot';
  you_seat: number | null;
  turn_seat: number | null;
  seats: string[];
  view: PublicGameState;
  events: RuleEvent[];
  actor_seat: number | null;
  action_id: string | null;
  winners: string[] | null;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

// ---- WebSocket envelopes ----------------------------------------------------

export interface Envelope<T = unknown> {
  v: 1;
  type: string;
  seq: number;
  payload: T;
}

export interface WelcomePayload {
  protocol: number;
  conn_id: string;
  user: Profile;
  heartbeat_ms: number;
  idle_timeout_ms: number;
  reconnect_grace_ms: number;
  /** total time offline (from the disconnect) after which a seat forfeits */
  abandon_after_ms: number;
  server_time: string;
}

export interface RoomSnapshotPayload {
  room: RoomDetail;
  game: GameState | null;
  chat: ChatMessage[];
  presence: { user_id: string; state: LivePresence }[];
  resumed_from_seq: number;
  you: string;
}

export interface WsErrorPayload {
  reply_to: number;
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface AckPayload {
  reply_to: number;
  status?: 'applied' | 'duplicate';
  version?: number;
  client_msg_id?: string;
  type?: string;
}

export type ServerMessage =
  | Envelope<WelcomePayload> & { type: 'welcome' }
  | Envelope<{ t?: unknown; server_time: string }> & { type: 'pong' }
  | Envelope<AckPayload> & { type: 'ack' }
  | Envelope<WsErrorPayload> & { type: 'error' }
  | Envelope<{ rooms: RoomSummary[] }> & { type: 'lobby.snapshot' }
  | Envelope<{ room: RoomSummary }> & { type: 'lobby.room_upsert' }
  | Envelope<{ room_id: string }> & { type: 'lobby.room_removed' }
  | Envelope<RoomSnapshotPayload> & { type: 'room.snapshot' }
  | Envelope<{ room: RoomDetail }> & { type: 'room.updated' }
  | Envelope<{ room_id: string }> & { type: 'room.left' }
  | Envelope<{ room_id: string }> & { type: 'room.closed' }
  | Envelope<{ room_id: string; reason: 'kicked_by_host' }> & { type: 'room.kicked' }
  | Envelope<{ user_id: string; state: LivePresence; grace_ms?: number }> & { type: 'presence' }
  | Envelope<GameState> & { type: 'game.state' }
  | Envelope<{ message: ChatMessage }> & { type: 'chat.message' };

/**
 * Room-scoped broadcasts increment the room seq by exactly one. `room.kicked` / `room.left` /
 * `room.closed` are connection-scoped (seq 0) and must NOT be listed here, or the gap detector
 * would treat them as stale duplicates and drop them.
 */
export const ROOM_EVENT_TYPES = new Set(['presence', 'room.updated', 'game.state', 'chat.message']);

export function emptyTokens(): Tokens {
  return { white: 0, blue: 0, green: 0, red: 0, black: 0, gold: 0 };
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  // Insecure-context fallback (plain http on a LAN IP has no crypto.randomUUID).
  const b = new Uint8Array(16);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
