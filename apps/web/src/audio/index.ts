import { useEffect, useSyncExternalStore } from 'react';
import type { Connection } from '../lib/connection';
import { SynthEngine } from './engine';
import { SoundManager } from './manager';
import { SoundSettings, type SoundPrefs } from './settings';

export { SOUND_NAMES, type SoundName } from './sounds';
export type { SoundPrefs } from './settings';

let engine: SynthEngine | null = null;
let settings: SoundSettings | null = null;
let manager: SoundManager | null = null;
let unlockInstalled = false;

/** Lazily created singletons (the module is imported on the server during Astro's prerender, so no work at import time). */
export function soundSettings(): SoundSettings {
  return (settings ??= new SoundSettings());
}

function soundEngine(): SynthEngine {
  engine ??= new SynthEngine();
  if (!unlockInstalled && typeof window !== 'undefined') {
    unlockInstalled = true;
    // Autoplay policy: the AudioContext may only start inside a user gesture.
    const unlock = () => engine?.unlock();
    for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(ev, unlock, { capture: true, passive: true });
  }
  return engine;
}

export function soundManager(): SoundManager {
  return (manager ??= new SoundManager({ output: soundEngine(), settings: soundSettings() }));
}

/** Observe the live socket stream and play game sounds for as long as the calling component is mounted. */
export function useGameSounds(conn: Connection): void {
  useEffect(() => {
    const m = soundManager();
    const s = conn.store.getState();
    m.baseline({
      meId: s.me?.id ?? null,
      gameId: s.game?.game_id ?? null,
      version: s.game?.version ?? null,
      lastChatId: s.chat[s.chat.length - 1]?.id ?? null,
      presence: s.presence,
      members: s.room?.members.map((x) => x.user_id),
    });
    return conn.socket.onMessage((msg) => m.handle(msg));
  }, [conn]);
}

export function useSoundPrefs(): { prefs: SoundPrefs; set: (p: Partial<SoundPrefs>) => void; preview: () => void } {
  const st = soundSettings();
  const prefs = useSyncExternalStore(st.subscribe, st.get, st.get);
  return {
    prefs,
    set: (p) => {
      soundEngine().unlock();
      st.set(p);
    },
    preview: () => {
      soundEngine().unlock();
      soundEngine().play('take', 0, st.level);
    },
  };
}

/** Immediate client-side feedback (e.g. a rejected action). */
export function playLocalSound(name: Parameters<SoundManager['playLocal']>[0]): void {
  soundManager().playLocal(name);
}
