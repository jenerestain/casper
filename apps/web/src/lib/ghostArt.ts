// Pixel art for the Casper ghost mascot (16x16 body + a 3x5 glyph), shared by the React component and
// the generated edge pages. Pure data; colours are CSS variables so themes/tokens stay the single source.
import type { GhostMood } from './errorCatalog';

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
}

export const GHOST_VIEWBOX = '-1 0 21 16';

const BODY = [
  '.....######.....',
  '...##########...',
  '..############..',
  '..############..',
  '.##############.',
  '.##############.',
  '.##############.',
  '.##############.',
  '.##############.',
  '.##############.',
  '.##############.',
  '.##############.',
  '.##############.',
  '.####..##..####.',
  '.###...##...###.',
  '.##....##....##.',
];

const GLYPHS: Record<GhostMood, string[]> = {
  lost: ['###', '..#', '.##', '...', '.#.'], // ?
  sad: ['.#.', '.#.', '.#.', '...', '.#.'], // !
  sleepy: ['###', '..#', '.#.', '#..', '###'], // z
  shock: ['.#.', '.#.', '.#.', '...', '.#.'], // !
  blocked: ['#.#', '#.#', '.#.', '#.#', '#.#'], // x
};

const INK = 'var(--color-bg, #110f1d)';
const BODY_FILL = 'var(--color-primary, #b79cff)';
const SHADE = 'var(--color-primary-strong, #9a7bff)';
const GLYPH_FILL = 'var(--color-accent, #6ef0c2)';
const TEAR = 'var(--color-info, #6fc3ff)';

type Box = [number, number, number, number];
const FACE: Record<GhostMood, { ink: Box[]; extra?: [Box, string][] }> = {
  lost: { ink: [[4, 6, 2, 3], [10, 6, 2, 3], [7, 11, 2, 1]], extra: [[[4, 6, 1, 1], 'var(--color-text, #f3effd)'], [[10, 6, 1, 1], 'var(--color-text, #f3effd)']] },
  sad: { ink: [[4, 6, 2, 3], [10, 6, 2, 3], [6, 11, 4, 1], [5, 12, 1, 1], [10, 12, 1, 1]], extra: [[[4, 9, 1, 2], TEAR]] },
  sleepy: { ink: [[4, 8, 3, 1], [9, 8, 3, 1], [7, 11, 2, 1]] },
  shock: { ink: [[4, 5, 2, 3], [10, 5, 2, 3], [7, 10, 2, 3]] },
  blocked: { ink: [[4, 7, 3, 1], [9, 7, 3, 1], [5, 11, 6, 1]] },
};

/** Merge horizontal runs of body pixels into one rect per run (keeps the SVG tiny and crisp). */
export function ghostRects(mood: GhostMood): PixelRect[] {
  const out: PixelRect[] = [];
  BODY.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (row[x] !== '#') {
        x++;
        continue;
      }
      let w = 1;
      while (row[x + w] === '#') w++;
      out.push({ x, y, w, h: 1, fill: BODY_FILL });
      x += w;
    }
  });
  // right-hand shade + a highlight for depth
  out.push({ x: 14, y: 4, w: 1, h: 9, fill: SHADE }, { x: 3, y: 2, w: 2, h: 1, fill: 'rgb(255 255 255 / 0.35)' });
  const face = FACE[mood];
  for (const [x, y, w, h] of face.ink) out.push({ x, y, w, h, fill: INK });
  for (const [[x, y, w, h], fill] of face.extra ?? []) out.push({ x, y, w, h, fill });
  GLYPHS[mood].forEach((row, gy) => {
    for (let gx = 0; gx < row.length; gx++) if (row[gx] === '#') out.push({ x: 17 + gx, y: gy, w: 1, h: 1, fill: GLYPH_FILL });
  });
  return out;
}

/** Same art as an SVG string (used by the generated edge pages). */
export function ghostSvg(mood: GhostMood): string {
  const rects = ghostRects(mood)
    .map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${r.fill}"/>`)
    .join('');
  return `<svg class="ghost" viewBox="${GHOST_VIEWBOX}" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${rects}</svg>`;
}
