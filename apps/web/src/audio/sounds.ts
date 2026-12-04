// Original chiptune sound effects, described as data: a handful of square / triangle / noise blips each.
// Nothing here touches WebAudio, so it is unit-testable; `engine.ts` turns these into audio.

export const SOUND_NAMES = [
  'take',
  'reserve',
  'purchase',
  'reveal',
  'noble',
  'yourTurn',
  'finalRound',
  'win',
  'lose',
  'chat',
  'invalid',
  'joined',
  'left',
  'reconnected',
] as const;
export type SoundName = (typeof SOUND_NAMES)[number];

export type Wave = 'square' | 'triangle' | 'sawtooth' | 'noise';

export interface Note {
  /** start offset in seconds */
  at: number;
  /** duration in seconds */
  len: number;
  /** frequency in Hz, or [from, to] for a pitch slide; ignored for noise */
  hz: number | [number, number];
  wave: Wave;
  /** peak gain 0..1 (before master volume) */
  gain: number;
}

// Pitch helpers (equal temperament, A4 = 440)
const n = (semitonesFromA4: number) => 440 * 2 ** (semitonesFromA4 / 12);
const C4 = n(-9);
const D4 = n(-7);
const E4 = n(-5);
const G4 = n(-2);
const A4 = n(0);
const C5 = n(3);
const E5 = n(7);
const G5 = n(10);
const A5 = n(12);
const C6 = n(15);
const E6 = n(19);
const G6 = n(22);

const arp = (hzs: number[], step: number, len: number, wave: Wave, gain: number, at = 0): Note[] => hzs.map((hz, i) => ({ at: at + i * step, len, hz, wave, gain }));

export const SOUNDS: Record<SoundName, Note[]> = {
  take: [
    { at: 0, len: 0.05, hz: [880, 1175], wave: 'square', gain: 0.22 },
    { at: 0.06, len: 0.06, hz: [1175, 1568], wave: 'square', gain: 0.2 },
  ],
  reserve: [
    { at: 0, len: 0.07, hz: G4, wave: 'triangle', gain: 0.5 },
    { at: 0.08, len: 0.1, hz: [C5, E5], wave: 'triangle', gain: 0.5 },
  ],
  purchase: [...arp([C5, E5, G5, C6], 0.06, 0.07, 'square', 0.2), { at: 0.24, len: 0.16, hz: C6, wave: 'triangle', gain: 0.35 }],
  reveal: [
    { at: 0, len: 0.05, hz: 0, wave: 'noise', gain: 0.2 },
    { at: 0.04, len: 0.08, hz: [440, 740], wave: 'square', gain: 0.14 },
  ],
  noble: [...arp([G4, C5, E5, G5], 0.1, 0.1, 'square', 0.2), { at: 0.4, len: 0.35, hz: G5, wave: 'triangle', gain: 0.45 }, { at: 0.4, len: 0.35, hz: C5, wave: 'square', gain: 0.1 }],
  yourTurn: [
    { at: 0, len: 0.08, hz: A5, wave: 'triangle', gain: 0.5 },
    { at: 0.09, len: 0.16, hz: E6, wave: 'triangle', gain: 0.5 },
  ],
  finalRound: [
    ...[0, 0.16, 0.32].flatMap((at) => [
      { at, len: 0.07, hz: A4, wave: 'square' as const, gain: 0.2 },
      { at: at + 0.075, len: 0.07, hz: D4, wave: 'square' as const, gain: 0.2 },
    ]),
  ],
  win: [...arp([C5, E5, G5, C6, E6, G6], 0.09, 0.1, 'square', 0.2), { at: 0.6, len: 0.5, hz: G6, wave: 'triangle', gain: 0.4 }, { at: 0.6, len: 0.5, hz: C5, wave: 'square', gain: 0.1 }],
  lose: [
    { at: 0, len: 0.16, hz: G4, wave: 'triangle', gain: 0.5 },
    { at: 0.18, len: 0.16, hz: E4, wave: 'triangle', gain: 0.5 },
    { at: 0.36, len: 0.45, hz: [C4, C4 / 2], wave: 'triangle', gain: 0.5 },
  ],
  chat: [{ at: 0, len: 0.06, hz: [1320, 1760], wave: 'triangle', gain: 0.3 }],
  invalid: [
    { at: 0, len: 0.08, hz: [180, 130], wave: 'square', gain: 0.2 },
    { at: 0.1, len: 0.1, hz: [150, 100], wave: 'square', gain: 0.2 },
  ],
  joined: [
    { at: 0, len: 0.07, hz: C5, wave: 'triangle', gain: 0.45 },
    { at: 0.08, len: 0.1, hz: G5, wave: 'triangle', gain: 0.45 },
  ],
  left: [
    { at: 0, len: 0.07, hz: G5, wave: 'triangle', gain: 0.45 },
    { at: 0.08, len: 0.12, hz: C5, wave: 'triangle', gain: 0.45 },
  ],
  reconnected: arp([C5, E5, G5], 0.06, 0.06, 'triangle', 0.4),
};

/** Length of a sound in seconds (end of its last note). */
export function soundLength(name: SoundName): number {
  return Math.max(...SOUNDS[name].map((x) => x.at + x.len));
}
