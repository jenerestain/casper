import { describe, expect, it, vi } from 'vitest';
import type { GameState, RoomDetail, ServerMessage, ChatMessage } from '../lib/protocol';
import type { SoundOutput } from './engine';
import { soundsForGameEvents } from './events';
import { SoundManager } from './manager';
import { DEFAULT_PREFS, SOUND_STORAGE_KEY, SoundSettings, parsePrefs } from './settings';
import { SOUND_NAMES, SOUNDS, soundLength, type SoundName } from './sounds';

class MemStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
}

function setup(opts: { hidden?: boolean; storage?: MemStorage } = {}) {
  const played: { name: SoundName; delay: number; level: number }[] = [];
  const output: SoundOutput = { play: (name, delay, level) => played.push({ name, delay, level }) };
  const settings = new SoundSettings(opts.storage ?? new MemStorage());
  let hidden = opts.hidden ?? false;
  let t = 1_000_000;
  const m = new SoundManager({ output, settings, isHidden: () => hidden, now: () => t });
  return { m, played, settings, setHidden: (h: boolean) => (hidden = h), tick: (ms: number) => (t += ms), names: () => played.map((p) => p.name) };
}

const game = (over: Partial<GameState> = {}): GameState =>
  ({ game_id: 'g1', version: 1, status: 'playing', reason: 'action', you_seat: 0, turn_seat: 0, seats: ['me', 'u2'], view: {}, events: [], actor_seat: 1, action_id: null, winners: null, ...over }) as unknown as GameState;
const gameMsg = (g: GameState): ServerMessage => ({ v: 1, type: 'game.state', seq: 1, payload: g }) as ServerMessage;
const snapshot = (g: GameState | null, chat: ChatMessage[] = [], presence: { user_id: string; state: 'connected' | 'disconnected' }[] = []): ServerMessage =>
  ({ v: 1, type: 'room.snapshot', seq: 1, payload: { room: { members: [{ user_id: 'me' }, { user_id: 'u2' }] } as unknown as RoomDetail, game: g, chat, presence, resumed_from_seq: 0, you: 'me' } }) as ServerMessage;
const chatMsg = (id: number, user_id: string): ServerMessage => ({ v: 1, type: 'chat.message', seq: 1, payload: { message: { id, user_id, body: 'hi' } as ChatMessage } }) as ServerMessage;
const presenceMsg = (user_id: string, state: 'connected' | 'disconnected' | 'away' | 'forfeited'): ServerMessage => ({ v: 1, type: 'presence', seq: 1, payload: { user_id, state } }) as ServerMessage;
const roomUpdated = (ids: string[]): ServerMessage => ({ v: 1, type: 'room.updated', seq: 1, payload: { room: { members: ids.map((user_id) => ({ user_id })) } as unknown as RoomDetail } }) as ServerMessage;

describe('sound definitions', () => {
  it('has a short, bounded recipe for every sound', () => {
    for (const n of SOUND_NAMES) {
      expect(SOUNDS[n].length).toBeGreaterThan(0);
      expect(soundLength(n)).toBeLessThan(1.3);
      for (const note of SOUNDS[n]) expect(note.gain).toBeLessThanOrEqual(0.5);
    }
  });
});

describe('event → sound mapping', () => {
  it('maps shared game events for everyone', () => {
    expect(soundsForGameEvents([{ type: 'took_tokens', player: 1 }], 0)).toEqual(['take']);
    expect(soundsForGameEvents([{ type: 'reserved', player: 1 }], 0)).toEqual(['reserve']);
    expect(soundsForGameEvents([{ type: 'purchased', player: 1 }, { type: 'card_revealed' }, { type: 'noble_visited', player: 1 }], 0)).toEqual(['purchase', 'reveal', 'noble']);
    expect(soundsForGameEvents([{ type: 'final_round_triggered', player: 1 }], null)).toEqual(['finalRound']);
  });
  it('plays "your turn" only for the seat whose turn started', () => {
    const ev = [{ type: 'took_tokens', player: 0 }, { type: 'turn_started', player: 1 }];
    expect(soundsForGameEvents(ev, 1)).toEqual(['take', 'yourTurn']);
    expect(soundsForGameEvents(ev, 0)).toEqual(['take']);
    expect(soundsForGameEvents(ev, null)).toEqual(['take']);
  });
  it('win / lose for seated players only, and no turn ding when the game ends', () => {
    const ev = [{ type: 'purchased', player: 0 }, { type: 'turn_started', player: 1 }, { type: 'game_ended', winners: [1] }];
    expect(soundsForGameEvents(ev, 1)).toEqual(['purchase', 'win']);
    expect(soundsForGameEvents(ev, 0)).toEqual(['purchase', 'lose']);
    expect(soundsForGameEvents(ev, null)).toEqual(['purchase']);
  });
  it('collapses repeats and caps the batch', () => {
    expect(soundsForGameEvents([{ type: 'card_revealed' }, { type: 'card_revealed' }], 0)).toEqual(['reveal']);
    const many = [{ type: 'took_tokens' }, { type: 'reserved' }, { type: 'purchased' }, { type: 'card_revealed' }, { type: 'noble_visited' }, { type: 'final_round_triggered' }];
    expect(soundsForGameEvents(many, 0)).toHaveLength(4);
  });
});

describe('SoundManager', () => {
  it('plays game events from live game.state messages, queued one after another', () => {
    const { m, played, names } = setup();
    m.baseline({ meId: 'me', gameId: 'g1', version: 1 });
    m.handle(gameMsg(game({ version: 2, events: [{ type: 'purchased', player: 1 }, { type: 'card_revealed' }, { type: 'turn_started', player: 0 }] })));
    expect(names()).toEqual(['purchase', 'reveal', 'yourTurn']);
    expect(played[0]!.delay).toBe(0);
    expect(played[1]!.delay).toBeGreaterThan(0);
    expect(played[2]!.delay).toBeGreaterThan(played[1]!.delay);
  });

  it('never replays: stale versions, duplicates, snapshot-reason states and room.snapshot are silent', () => {
    const { m, names } = setup();
    m.baseline({ meId: 'me', gameId: 'g1', version: 5 });
    const ev = [{ type: 'took_tokens', player: 1 }];
    m.handle(gameMsg(game({ version: 5, events: ev }))); // same version
    m.handle(gameMsg(game({ version: 4, events: ev }))); // older
    m.handle(gameMsg(game({ version: 9, reason: 'snapshot', events: ev }))); // resync flavour
    m.handle(snapshot(game({ version: 12, events: ev }), [{ id: 3 } as ChatMessage]));
    expect(names()).toEqual([]);
    m.handle(gameMsg(game({ version: 12, events: ev }))); // duplicate of snapshot version
    expect(names()).toEqual([]);
    m.handle(gameMsg(game({ version: 13, events: ev }))); // genuinely new
    expect(names()).toEqual(['take']);
    m.handle(gameMsg(game({ version: 13, events: ev })));
    expect(names()).toEqual(['take']);
  });

  it('reconnect: a snapshot followed by the already-seen chat does not ding again', () => {
    const { m, names } = setup();
    m.baseline({ meId: 'me', gameId: 'g1', version: 1, lastChatId: 4 });
    m.handle(chatMsg(5, 'u2'));
    expect(names()).toEqual(['chat']);
    m.handle(snapshot(game(), [{ id: 5 } as ChatMessage, { id: 6 } as ChatMessage]));
    m.handle(chatMsg(6, 'u2'));
    m.handle(chatMsg(5, 'u2'));
    expect(names()).toEqual(['chat']);
  });

  it('ignores my own chat messages', () => {
    const { m, names } = setup();
    m.baseline({ meId: 'me', lastChatId: 0 });
    m.handle(chatMsg(1, 'me'));
    expect(names()).toEqual([]);
  });

  it('presence: joined / left / reconnected, never for me, and a drop is announced once', () => {
    const { m, names, tick } = setup();
    m.baseline({ meId: 'me', presence: { u2: 'connected' } });
    m.handle(presenceMsg('u2', 'disconnected'));
    tick(5000);
    m.handle(presenceMsg('u2', 'connected'));
    tick(5000);
    m.handle(presenceMsg('u3', 'connected')); // never seen before → joined
    m.handle(presenceMsg('me', 'disconnected'));
    tick(5000);
    m.handle(presenceMsg('u2', 'away'));
    tick(5000);
    m.handle(presenceMsg('u2', 'forfeited')); // already announced when they dropped
    expect(names()).toEqual(['left', 'reconnected', 'joined', 'left']);
  });

  it('room.updated: member added / removed', () => {
    const { m, names, tick } = setup();
    m.baseline({ meId: 'me', members: ['me', 'u2'] });
    m.handle(roomUpdated(['me', 'u2', 'u3']));
    tick(5000);
    m.handle(roomUpdated(['me', 'u3']));
    expect(names()).toEqual(['joined', 'left']);
  });

  it('is silent while the tab is hidden or when muted / volume 0; honours the volume', () => {
    const t = setup({ hidden: true });
    t.m.baseline({ meId: 'me', gameId: 'g1', version: 1 });
    t.m.handle(gameMsg(game({ version: 2, events: [{ type: 'took_tokens' }] })));
    expect(t.names()).toEqual([]);
    t.setHidden(false);
    t.settings.set({ muted: true });
    t.m.handle(gameMsg(game({ version: 3, events: [{ type: 'took_tokens' }] })));
    expect(t.names()).toEqual([]);
    t.settings.set({ muted: false, volume: 0 });
    t.m.handle(gameMsg(game({ version: 4, events: [{ type: 'took_tokens' }] })));
    expect(t.names()).toEqual([]);
    t.settings.set({ volume: 0.25 });
    t.m.handle(gameMsg(game({ version: 5, events: [{ type: 'took_tokens' }] })));
    expect(t.played).toEqual([{ name: 'take', delay: 0, level: 0.25 }]);
  });

  it('plays local feedback (invalid action) through the same gates', () => {
    const t = setup();
    t.m.playLocal('invalid');
    t.settings.set({ muted: true });
    t.m.playLocal('invalid');
    expect(t.names()).toEqual(['invalid']);
  });

  it('a new game starts silently unless it is the "started" transition', () => {
    const t = setup();
    t.m.baseline({ meId: 'me', gameId: 'g1', version: 9 });
    t.m.handle(gameMsg(game({ game_id: 'g2', version: 1, reason: 'action', events: [{ type: 'took_tokens' }] })));
    expect(t.names()).toEqual([]);
    t.m.handle(gameMsg(game({ game_id: 'g3', version: 1, reason: 'started', events: [{ type: 'turn_started', player: 0 }] })));
    expect(t.names()).toEqual(['yourTurn']);
  });
});

describe('SoundSettings', () => {
  it('defaults to a moderate volume, unmuted', () => {
    const s = new SoundSettings(new MemStorage());
    expect(s.get()).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS.muted).toBe(false);
    expect(DEFAULT_PREFS.volume).toBeGreaterThan(0.2);
    expect(DEFAULT_PREFS.volume).toBeLessThan(0.9);
  });
  it('persists mute and volume to localStorage and restores them', () => {
    const store = new MemStorage();
    const a = new SoundSettings(store);
    const spy = vi.fn();
    a.subscribe(spy);
    a.set({ muted: true });
    a.set({ volume: 0.3 });
    a.set({ volume: 0.3 }); // no change → no notification
    expect(spy).toHaveBeenCalledTimes(2);
    expect(JSON.parse(store.data.get(SOUND_STORAGE_KEY)!)).toEqual({ muted: true, volume: 0.3 });
    const b = new SoundSettings(store);
    expect(b.get()).toEqual({ muted: true, volume: 0.3 });
    expect(b.level).toBe(0);
  });
  it('clamps and survives corrupt storage', () => {
    expect(parsePrefs('{"muted":"yes","volume":7}')).toEqual({ muted: false, volume: 1 });
    expect(parsePrefs('not json')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    const s = new SoundSettings(new MemStorage());
    s.set({ volume: -3 });
    expect(s.get().volume).toBe(0);
  });
  it('works without any storage', () => {
    const s = new SoundSettings(null);
    s.set({ muted: true });
    expect(s.get().muted).toBe(true);
  });
});
