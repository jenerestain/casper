// Pure, DOM-free pixel-art helpers (unit-testable): palette, bitmap font, grid snapping.
import type { Color, Gem } from '../lib/protocol';

export const SNAP = 1 / 8;

/** Snap a world coordinate to the scene grid (1/8 unit) — "snap everything". */
export function snap(v: number, step = SNAP): number {
  return Math.round(v / step) * step;
}

/** Quantised animation clock: progress only changes in `steps` discrete jumps. */
export function stepped(t: number, steps: number): number {
  const c = Math.max(0, Math.min(1, t));
  return Math.round(c * steps) / steps;
}

export interface Palette {
  gems: Record<Gem, string>;
  table: string;
  tableDark: string;
  wood: string;
  surface: string;
  line: string;
  primary: string;
  accent: string;
  text: string;
  bg: string;
}

export const DEFAULT_PALETTE: Palette = {
  gems: { white: '#f4f1e8', blue: '#3f7cff', green: '#2fc46a', red: '#ea3b4c', black: '#3a3556', gold: '#ffcf33' },
  table: '#2a5a4f',
  tableDark: '#1f453d',
  wood: '#5b3a29',
  surface: '#1b1730',
  line: '#43387a',
  primary: '#b79cff',
  accent: '#6ef0c2',
  text: '#f3effd',
  bg: '#110f1d',
};

/** Read the design tokens from CSS custom properties (single source of truth: styles/global.css). */
export function readPalette(root: Element = document.documentElement): Palette {
  const cs = getComputedStyle(root);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const d = DEFAULT_PALETTE;
  return {
    gems: {
      white: v('--color-gem-white', d.gems.white),
      blue: v('--color-gem-blue', d.gems.blue),
      green: v('--color-gem-green', d.gems.green),
      red: v('--color-gem-red', d.gems.red),
      black: v('--color-gem-black', d.gems.black),
      gold: v('--color-gem-gold', d.gems.gold),
    },
    table: v('--color-table', d.table),
    tableDark: v('--color-table-dark', d.tableDark),
    wood: v('--color-wood', d.wood),
    surface: v('--color-surface', d.surface),
    line: v('--color-line', d.line),
    primary: v('--color-primary', d.primary),
    accent: v('--color-accent', d.accent),
    text: v('--color-text', d.text),
    bg: v('--color-bg', d.bg),
  };
}

// 3x5 bitmap digits
const DIGITS: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  x: ['000', '101', '010', '101', '000'],
};

export function glyph(ch: string): string[] {
  return DIGITS[ch] ?? DIGITS['0']!;
}

/** Width in texels of a string drawn with the 3x5 font at `scale`. */
export function textWidth(s: string, scale = 1): number {
  return s.length === 0 ? 0 : (s.length * 4 - 1) * scale;
}

/** Bonus-gem icon (8x7) shared by texture painters. 'o' outline, 'f' fill, 'h' highlight, 'g' shade. */
export const GEM_GLYPH = ['...oo...', '..ohfo..', '.ohffgo.', 'ohffffgo', '.ohfggo.', '..ofgo..', '...oo...'];

/** Dark/light variants (hex) used for shading in textures. */
export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(c + amt * (amt < 0 ? c : 255 - c))));
  const r = f((n >> 16) & 255);
  const g = f((n >> 8) & 255);
  const b = f(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

export const COLOR_ORDER: readonly Color[] = ['white', 'blue', 'green', 'red', 'black'];
