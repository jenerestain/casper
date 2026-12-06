import { describe, expect, it } from 'vitest';
import { initialState, lastChatId, mergeChat, reduce, Store, type ClientState } from './store';
import type { ChatMessage, GameState, RoomDetail, RoomSummary, ServerMessage } from './protocol';

const room = (over: Partial<RoomDetail> = {}): RoomDetail => ({
  id: 'r1', code: 'ABC123', name: 'Room', host_id: 'u1', max_players: 4, is_private: false, status: 'lobby', game_id: null,
  created_at: '', updated_at: '', members: [], ...over,
});
const chat = (id: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id, room_id: 'r1', user_id: 'u2', username: 'bob', display_name: 'Bob', avatar_v: 0, body: `m${id}`, client_msg_id: null, created_at: '', ...over,
});
const game = (version: number, over: Partial<GameState> = {}): GameState => ({
  game_id: 'g1', version, status: 'playing', reason: 'action', you_seat: 0, turn_seat: 0, seats: ['u1', 'u2'],
  view: {} as GameState['view'], events: [{ type: 'passed' }], actor_seat: 0, action_id: null, winners: null, ...over,
});
const msg = <T extends ServerMessage['type']>(type: T, payload: unknown, seq = 1) => ({ v: 1, type, seq, payload }) as unknown as ServerMessage;

describe('reducer', () => {
  it('snapshot replaces room/game/presence and merges chat deduped by id', () => {
    let s: ClientState = { ...initialState, room: room(), chat: [chat(1), chat(2)] };
    s = reduce(s, msg('room.snapshot', {
      room: room({ status: 'playing' }), game: game(4), chat: [chat(2), chat(3)],
      presence: [{ user_id: 'u1', state: 'connected' }, { user_id: 'u2', state: 'disconnected' }], resumed_from_seq: 3, you: 'u1',
    }));
    expect(s.room!.status).toBe('playing');
    expect(s.chat.map((c) => c.id)).toEqual([1, 2, 3]);
    expect(s.presence).toEqual({ u1: 'connected', u2: 'disconnected' });
    expect(s.synced).toBe(true);
    expect(lastChatId(s)).toBe(3);
  });

  it('snapshot never overwrites a newer version of the same game, but replaces a different game', () => {
    let s: ClientState = { ...initialState, room: room(), game: game(10) };
    s = reduce(s, msg('room.snapshot', { room: room(), game: game(2), chat: [], presence: [], resumed_from_seq: 0, you: 'u1' }));
    expect(s.game!.version).toBe(10);
    s = reduce(s, msg('room.snapshot', { room: room(), game: game(12), chat: [], presence: [], resumed_from_seq: 0, you: 'u1' }));
    expect(s.game!.version).toBe(12);
    s = reduce(s, msg('room.snapshot', { room: room(), game: game(1, { game_id: 'g2' }), chat: [], presence: [], resumed_from_seq: 0, you: 'u1' }));
    expect(s.game!.game_id).toBe('g2');
    expect(s.game!.version).toBe(1);
  });

  it('game.state is applied only when version >= current', () => {
    let s: ClientState = { ...initialState, game: game(5) };
    const same = s;
    s = reduce(s, msg('game.state', game(4)));
    expect(s).toBe(same);
    s = reduce(s, msg('game.state', game(6)));
    expect(s.game!.version).toBe(6);
    expect(s.lastEvents?.version).toBe(6);
  });

  it('chat.message dedupes by id, counts unread only for others, and clears pending', () => {
    let s: ClientState = { ...initialState, me: { id: 'u1' } as never, pendingChat: [{ client_msg_id: 'c1', body: 'hey' }] };
    s = reduce(s, msg('chat.message', { message: chat(1, { user_id: 'u1', client_msg_id: 'c1' }) }));
    expect(s.pendingChat).toHaveLength(0);
    expect(s.unread).toBe(0);
    s = reduce(s, msg('chat.message', { message: chat(2) }));
    s = reduce(s, msg('chat.message', { message: chat(2) }));
    expect(s.chat).toHaveLength(2);
    expect(s.unread).toBe(1);
    expect(reduce(s, { kind: 'local/read' }).unread).toBe(0);
  });

  it('presence is last-write-wins; room.updated replaces; room.left/closed flag the end', () => {
    let s: ClientState = { ...initialState, room: room() };
    s = reduce(s, msg('presence', { user_id: 'u2', state: 'disconnected', grace_ms: 60000 }));
    s = reduce(s, msg('presence', { user_id: 'u2', state: 'away' }));
    expect(s.presence.u2).toBe('away');
    s = reduce(s, msg('room.updated', { room: room({ name: 'New' }) }));
    expect(s.room!.name).toBe('New');
    expect(reduce(s, msg('room.left', { room_id: 'r1' })).ended).toBe('left');
    expect(reduce(s, msg('room.closed', { room_id: 'r1' })).ended).toBe('closed');
    expect(reduce(s, msg('room.kicked', { room_id: 'r1', reason: 'kicked_by_host' })).ended).toBe('kicked');
  });

  it('maintains the lobby list (snapshot, upsert, remove)', () => {
    const rs = (id: string) => ({ id, name: id }) as unknown as RoomSummary;
    let s = reduce(initialState, msg('lobby.snapshot', { rooms: [rs('a')] }));
    s = reduce(s, msg('lobby.room_upsert', { room: rs('b') }));
    s = reduce(s, msg('lobby.room_upsert', { room: { ...rs('a'), name: 'A2' } }));
    expect(s.lobby!.map((r) => r.id)).toEqual(['b', 'a']);
    expect(s.lobby!.find((r) => r.id === 'a')!.name).toBe('A2');
    s = reduce(s, msg('lobby.room_removed', { room_id: 'b' }));
    expect(s.lobby!.map((r) => r.id)).toEqual(['a']);
  });

  it('mergeChat sorts and caps', () => {
    expect(mergeChat([chat(5)], [chat(3), chat(4)]).map((c) => c.id)).toEqual([3, 4, 5]);
    const many = Array.from({ length: 400 }, (_, i) => chat(i + 1));
    expect(mergeChat([], many)).toHaveLength(300);
  });

  it('Store notifies subscribers only on change', () => {
    const st = new Store();
    let n = 0;
    st.subscribe(() => n++);
    st.dispatch({ kind: 'local/read' });
    expect(n).toBe(0);
    st.dispatch(msg('welcome', { user: { id: 'u1' } }));
    expect(n).toBe(1);
    expect(st.getState().me!.id).toBe('u1');
  });

  it('keeps the server disconnect limits from welcome (and across a room reset)', () => {
    const st = new Store();
    st.dispatch(msg('welcome', { user: { id: 'u1' }, reconnect_grace_ms: 180000, abandon_after_ms: 900000 }));
    expect(st.getState().limits).toEqual({ reconnectGraceMs: 180000, abandonAfterMs: 900000 });
    st.dispatch({ kind: 'local/reset_room' });
    expect(st.getState().limits).toEqual({ reconnectGraceMs: 180000, abandonAfterMs: 900000 });
    st.dispatch(msg('welcome', { user: { id: 'u1' } })); // an older server without the field
    expect(st.getState().limits).not.toBeNull();
  });
});
