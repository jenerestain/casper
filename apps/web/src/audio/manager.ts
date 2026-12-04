// Turns the live server message stream into sound effects.
//
// Rules:
//  * sounds are driven by server messages (game.state events, chat.message, presence, room.updated) — never by optimistic UI —
//    so every player hears the same game events;
//  * `room.snapshot` (first load, reconnect/resume) only re-seeds what we already "know": it never plays anything,
//    and `game.state` with reason "snapshot" or a version we have already seen is ignored → no replays;
//  * nothing plays while the tab is hidden or while muted.
import type { ServerMessage } from '../lib/protocol';
import { soundsForGameEvents } from './events';
import type { SoundOutput } from './engine';
import type { SoundSettings } from './settings';
import { soundLength, type SoundName } from './sounds';

export interface SoundManagerDeps {
  output: SoundOutput;
  settings: SoundSettings;
  isHidden?: () => boolean;
  now?: () => number;
}

/** What the manager already knows when it starts listening (e.g. the store state when the game screen mounts). */
export interface SoundBaseline {
  meId?: string | null;
  gameId?: string | null;
  version?: number | null;
  lastChatId?: number | null;
  presence?: Record<string, string>;
  members?: string[];
}

const GAP = 0.04; // seconds between queued sounds
const DEBOUNCE_MS = 1500;

export class SoundManager {
  private meId: string | null = null;
  private gameId: string | null = null;
  private version = -1;
  private lastChatId = -1;
  private presence = new Map<string, string>();
  private members: Set<string> | null = null;
  private recent = new Map<string, number>();
  private readonly isHidden: () => boolean;
  private readonly now: () => number;

  constructor(private deps: SoundManagerDeps) {
    this.isHidden = deps.isHidden ?? (() => typeof document !== 'undefined' && document.hidden);
    this.now = deps.now ?? (() => Date.now());
  }

  /** Seed with already-known state; nothing is played. */
  baseline(b: SoundBaseline): void {
    this.meId = b.meId ?? this.meId;
    this.gameId = b.gameId ?? null;
    this.version = b.version ?? -1;
    this.lastChatId = Math.max(this.lastChatId, b.lastChatId ?? -1);
    if (b.presence) this.presence = new Map(Object.entries(b.presence));
    if (b.members) this.members = new Set(b.members);
  }

  /** Immediate, client-side sounds (invalid action). */
  playLocal(name: SoundName): void {
    this.play([name]);
  }

  handle(msg: ServerMessage): void {
    switch (msg.type) {
      case 'welcome':
        this.meId = msg.payload.user.id;
        return;
      case 'room.snapshot': {
        const p = msg.payload;
        this.meId = p.you || this.meId;
        const sameGame = p.game !== null && p.game.game_id === this.gameId;
        this.gameId = p.game?.game_id ?? null;
        this.version = Math.max(sameGame ? this.version : -1, p.game?.version ?? -1);
        for (const c of p.chat) this.lastChatId = Math.max(this.lastChatId, c.id);
        this.presence = new Map(p.presence.map((e) => [e.user_id, e.state]));
        this.members = new Set(p.room.members.map((m) => m.user_id));
        return;
      }
      case 'game.state': {
        const g = msg.payload;
        const fresh = g.game_id !== this.gameId || g.version > this.version;
        const newGame = g.game_id !== this.gameId;
        this.gameId = g.game_id;
        if (!fresh) return;
        this.version = g.version;
        // a snapshot-flavoured state, or the first state we ever see for a game, is context, not news
        if (g.reason === 'snapshot' || (newGame && g.reason !== 'started')) return;
        this.play(soundsForGameEvents(g.events, g.you_seat));
        return;
      }
      case 'chat.message': {
        const m = msg.payload.message;
        if (m.id <= this.lastChatId) return;
        this.lastChatId = m.id;
        if (m.user_id === this.meId) return;
        this.play(['chat']);
        return;
      }
      case 'presence': {
        const { user_id: uid, state } = msg.payload;
        const prev = this.presence.get(uid);
        this.presence.set(uid, state);
        if (uid === this.meId || prev === state) return;
        if (state === 'connected') this.playOnce(`${uid}:in`, prev === undefined ? 'joined' : 'reconnected');
        else if (state === 'disconnected' || state === 'away' || state === 'forfeited') {
          if (prev === 'forfeited') return;
          if (state === 'forfeited' && (prev === 'away' || prev === 'disconnected')) return; // already announced when they dropped
          this.playOnce(`${uid}:out`, 'left');
        }
        return;
      }
      case 'room.updated': {
        const next = new Set(msg.payload.room.members.map((m) => m.user_id));
        const prev = this.members;
        this.members = next;
        if (!prev) return;
        for (const id of next) if (!prev.has(id) && id !== this.meId) this.playOnce(`${id}:in`, 'joined');
        for (const id of prev) if (!next.has(id) && id !== this.meId) this.playOnce(`${id}:out`, 'left');
        return;
      }
      default:
        return;
    }
  }

  private playOnce(key: string, name: SoundName) {
    const t = this.now();
    const last = this.recent.get(key);
    if (last !== undefined && t - last < DEBOUNCE_MS) return;
    this.recent.set(key, t);
    this.play([name]);
  }

  private play(names: SoundName[]): void {
    if (names.length === 0 || this.isHidden()) return;
    const level = this.deps.settings.level;
    if (level <= 0) return;
    let delay = 0;
    for (const n of names) {
      this.deps.output.play(n, delay, level);
      delay += Math.min(soundLength(n), 0.35) + GAP;
    }
  }
}
