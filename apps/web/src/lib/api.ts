import { getConfig } from './config';
import type { ApiErrorBody, ChatMessage, Profile, RoomDetail, RoomStatus, RoomSummary, GameState } from './protocol';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  get isAuth(): boolean {
    return this.status === 401;
  }
}

type FetchLike = typeof fetch;

export interface ApiClientOptions {
  fetchImpl?: FetchLike;
  apiBase?: string;
  apiKey?: () => string;
}

/** Typed REST client for docs/protocol.md §3. */
export class ApiClient {
  private readonly fetchImpl: FetchLike;
  private readonly base: () => string;
  private readonly key: () => string;

  constructor(opts: ApiClientOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.base = () => opts.apiBase ?? getConfig().apiBase;
    this.key = opts.apiKey ?? (() => getConfig().apiKey);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base()}${path}`, {
        method,
        credentials: 'same-origin',
        headers: {
          'X-Api-Key': this.key(),
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, 'network', 'Network error — check your connection');
    }
    const text = await res.text();
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    if (!res.ok) {
      const e = (json as ApiErrorBody | null)?.error;
      throw new ApiError(res.status, e?.code ?? `http_${res.status}`, e?.message ?? (text || res.statusText), e?.details);
    }
    return json as T;
  }

  me = () => this.request<{ profile: Profile }>('GET', '/me').then((r) => r.profile);
  updateMe = (display_name: string) => this.request<{ profile: Profile }>('PATCH', '/me', { display_name }).then((r) => r.profile);
  listRooms = (status: RoomStatus = 'lobby') => this.request<{ rooms: RoomSummary[] }>('GET', `/rooms?status=${status}`).then((r) => r.rooms);
  createRoom = (name: string, max_players: number) => this.request<{ room: RoomDetail }>('POST', '/rooms', { name, max_players }).then((r) => r.room);
  joinByCode = (code: string) => this.request<{ room: RoomDetail }>('POST', '/rooms/join', { code }).then((r) => r.room);
  getRoom = (id: string) => this.request<{ room: RoomDetail }>('GET', `/rooms/${id}`).then((r) => r.room);
  joinRoom = (id: string) => this.request<{ room: RoomDetail }>('POST', `/rooms/${id}/join`).then((r) => r.room);
  leaveRoom = (id: string) => this.request<{ ok: true }>('POST', `/rooms/${id}/leave`);
  startRoom = (id: string) => this.request<{ room: RoomDetail }>('POST', `/rooms/${id}/start`).then((r) => r.room);
  resign = (id: string) => this.request<{ ok: true }>('POST', `/rooms/${id}/resign`);
  getGame = (id: string) => this.request<{ game: GameState | null }>('GET', `/rooms/${id}/game`).then((r) => r.game);
  getChat = (id: string, before?: number, limit = 50) =>
    this.request<{ messages: ChatMessage[] }>('GET', `/rooms/${id}/chat?limit=${limit}${before ? `&before=${before}` : ''}`).then((r) => r.messages);
}

export const api = new ApiClient();
