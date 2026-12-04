// Sound preferences (mute + volume), persisted in localStorage and observable (useSyncExternalStore-friendly).

export interface SoundPrefs {
  muted: boolean;
  /** 0..1 */
  volume: number;
}

export const SOUND_STORAGE_KEY = 'casper:sound';
export const DEFAULT_PREFS: SoundPrefs = { muted: false, volume: 0.6 };

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : DEFAULT_PREFS.volume);

export function parsePrefs(raw: string | null): SoundPrefs {
  if (!raw) return { ...DEFAULT_PREFS };
  try {
    const o = JSON.parse(raw) as Partial<SoundPrefs>;
    return { muted: typeof o.muted === 'boolean' ? o.muted : DEFAULT_PREFS.muted, volume: typeof o.volume === 'number' ? clamp01(o.volume) : DEFAULT_PREFS.volume };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export class SoundSettings {
  private prefs: SoundPrefs;
  private listeners = new Set<() => void>();

  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'> | null = defaultStorage()) {
    let raw: string | null = null;
    try {
      raw = storage?.getItem(SOUND_STORAGE_KEY) ?? null;
    } catch {
      /* private mode */
    }
    this.prefs = parsePrefs(raw);
  }

  get = (): SoundPrefs => this.prefs;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  set(patch: Partial<SoundPrefs>): void {
    const next: SoundPrefs = { muted: patch.muted ?? this.prefs.muted, volume: clamp01(patch.volume ?? this.prefs.volume) };
    if (next.muted === this.prefs.muted && next.volume === this.prefs.volume) return;
    this.prefs = next;
    try {
      this.storage?.setItem(SOUND_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* quota / private mode: the preference just won't persist */
    }
    for (const fn of [...this.listeners]) fn();
  }

  /** Effective loudness: 0 when muted. */
  get level(): number {
    return this.prefs.muted ? 0 : this.prefs.volume;
  }
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
