// Procedural 8-bit textures drawn on tiny canvases. NearestFilter, no mipmaps — crisp pixels at any zoom.
import * as THREE from 'three';
import type { Card, Color, Gem, Noble } from '../lib/protocol';
import { COLORS } from '../lib/protocol';
import { GEM_GLYPH, glyph, shade, textWidth, type Palette } from './pixel';

export const CARD_PX = { w: 64, h: 88 };
const NOBLE_PX = 64;
const TOKEN_PX = 24;

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { alpha: true })!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

export function pixelTexture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 1;
  t.needsUpdate = true;
  return t;
}

function px(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string) {
  ctx.fillStyle = fill;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

export function drawText(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, scale: number, fill: string, shadow?: string) {
  [...s].forEach((ch, i) => {
    const g = glyph(ch);
    const ox = x + i * 4 * scale;
    for (const [dx, dy, col] of shadow ? ([[scale, scale, shadow], [0, 0, fill]] as const) : ([[0, 0, fill]] as const))
      g.forEach((row, ry) => {
        for (let rx = 0; rx < 3; rx++) if (row[rx] === '1') px(ctx, ox + rx * scale + dx, y + ry * scale + dy, scale, scale, col);
      });
  });
}

export function drawGem(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, scale = 1) {
  GEM_GLYPH.forEach((row, ry) => {
    for (let rx = 0; rx < row.length; rx++) {
      const c = row[rx];
      if (c === '.') continue;
      const fill = c === 'o' ? '#07050f' : c === 'h' ? shade(color, 0.55) : c === 'g' ? shade(color, -0.35) : color;
      px(ctx, x + rx * scale, y + ry * scale, scale, scale, fill);
    }
  });
}

const BONUS_BG: Record<Color, string> = { white: '#4d4a63', blue: '#23407f', green: '#1d6a40', red: '#7e2432', black: '#2b2740' };
const INK = '#07050f';

/** 3x5 digit with a 1-texel outline so it stays readable on any plate colour. */
function outlinedDigit(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, scale: number, fill: string, outline: string) {
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]] as const) drawText(ctx, s, x + dx, y + dy, scale, outline);
  drawText(ctx, s, x, y, scale, fill);
}

/**
 * Cost chip: an outlined plate (dark edge + light ring, so white *and* black plates both stand out from the card)
 * with a big (4x scale = 12x20 texel) digit, plus a small gem glyph when the chip is wide enough (colour-blind aid).
 */
const CHIP = { w: 28, h: 28 };
function costChip(ctx: CanvasRenderingContext2D, pal: Palette, x: number, y: number, color: Color, n: number, w = CHIP.w, h = CHIP.h) {
  const fill = pal.gems[color];
  const light = color === 'white';
  px(ctx, x, y, w, h, INK);
  px(ctx, x + 1, y + 1, w - 2, h - 2, light ? INK : pal.text);
  px(ctx, x + 2, y + 2, w - 4, h - 4, fill);
  px(ctx, x + 2, y + 2, w - 4, 2, shade(fill, light ? -0.08 : 0.35));
  const gemShade = light ? shade(fill, -0.3) : shade(fill, 0.55);
  const digitFill = light ? INK : '#ffffff';
  const digitEdge = light ? shade(fill, 0.5) : INK;
  const dw = 12;
  if (w >= 26) {
    // wide chip: digit + gem side by side
    const gw = 8;
    const x0 = x + Math.floor((w - (dw + 2 + gw)) / 2);
    outlinedDigit(ctx, String(n), x0, y + Math.floor((h - 20) / 2), 4, digitFill, digitEdge);
    drawGem(ctx, x0 + dw + 2, y + Math.floor((h - 7) / 2), gemShade, 1);
  } else {
    // narrow, tall chip: gem on top, digit below
    drawGem(ctx, x + Math.floor((w - 8) / 2), y + 4, gemShade, 1);
    outlinedDigit(ctx, String(n), x + Math.floor((w - dw) / 2), y + h - 5 - 20, 4, digitFill, digitEdge);
  }
}

/** Front of a development card: points (top-left), bonus gem (top-right), big cost chips (bottom, 2 columns, at most 2 rows). */
export function drawCardFace(card: Card, pal: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas(CARD_PX.w, CARD_PX.h);
  const { w, h } = CARD_PX;
  const tint = BONUS_BG[card.bonus];
  px(ctx, 0, 0, w, h, INK);
  px(ctx, 1, 1, w - 2, h - 2, pal.surface);
  // header band in the bonus colour
  px(ctx, 2, 2, w - 4, 20, tint);
  px(ctx, 2, 20, w - 4, 2, shade(tint, -0.4));
  // dithered body pattern; density depends on tier
  for (let y = 23; y < h - 2; y += 2)
    for (let x = 2 + ((y / 2) % 2) * 2; x < w - 2; x += card.tier === 1 ? 6 : card.tier === 2 ? 4 : 3) px(ctx, x, y, 1, 1, shade(pal.surface, 0.08));
  // points
  if (card.points > 0) drawText(ctx, String(card.points), 5, 4, 3, '#ffffff', INK);
  // bonus gem
  drawGem(ctx, w - 8 * 2 - 5, 4, pal.gems[card.bonus], 2);
  // cost chips: bottom-up, two per row; only non-zero
  let k = 0;
  for (let i = COLORS.length - 1; i >= 0; i--) {
    const n = card.cost[i] ?? 0;
    if (n === 0) continue;
    const col = k % 2;
    const row = Math.floor(k / 2);
    costChip(ctx, pal, 3 + col * (CHIP.w + 2), h - 4 - CHIP.h - row * (CHIP.h + 2), COLORS[i]!, n);
    k++;
  }
  return c;
}

/** Back of a card; tier decides colour and number of pips. */
export function drawCardBack(tier: 1 | 2 | 3, pal: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas(CARD_PX.w, CARD_PX.h);
  const { w, h } = CARD_PX;
  const base = { 1: '#2f6b4f', 2: '#8a6a1f', 3: '#3b4f9a' }[tier];
  px(ctx, 0, 0, w, h, '#07050f');
  px(ctx, 1, 1, w - 2, h - 2, base);
  px(ctx, 3, 3, w - 6, h - 6, shade(base, -0.3));
  px(ctx, 4, 4, w - 8, h - 8, base);
  for (let y = 6; y < h - 6; y += 4) for (let x = 6 + ((y / 4) % 2) * 2; x < w - 6; x += 4) px(ctx, x, y, 2, 2, shade(base, 0.22));
  // ghost emblem
  const cx = w / 2 - 6;
  const cy = h / 2 - 7;
  const ghost = ['..####..', '.######.', '##.##.##', '########', '########', '########', '##.##.##', '#..#..#.'];
  ghost.forEach((r, ry) => [...r].forEach((ch, rx) => ch === '#' && px(ctx, cx + rx * 1.5, cy + ry * 1.5, 2, 2, ry === 2 && (rx === 2 || rx === 5) ? '#07050f' : pal.text)));
  for (let t = 0; t < tier; t++) px(ctx, w / 2 - (tier * 5) / 2 + t * 5, h - 10, 3, 3, pal.text);
  return c;
}

/** Noble tile: crown, 3 points, requirement chips. */
export function drawNobleFace(noble: Noble, pal: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas(NOBLE_PX, NOBLE_PX);
  px(ctx, 0, 0, NOBLE_PX, NOBLE_PX, '#07050f');
  px(ctx, 1, 1, NOBLE_PX - 2, NOBLE_PX - 2, '#5a3f86');
  px(ctx, 3, 3, NOBLE_PX - 6, NOBLE_PX - 6, '#3a2760');
  // crown
  const crown = ['#.#.#.#', '#######', '#######', '.#####.'];
  crown.forEach((r, ry) => [...r].forEach((ch, rx) => ch === '#' && px(ctx, 25 + rx * 2, 6 + ry * 2, 2, 2, pal.gems.gold)));
  drawText(ctx, String(noble.points), 6, 6, 3, '#ffffff', '#07050f');
  // requirement chips along the bottom: wide (with gem) for one or two, narrow for three
  const reqs = COLORS.map((col, i) => [col, noble.requirement[i] ?? 0] as const).filter(([, n]) => n > 0);
  const cw = reqs.length <= 2 ? 28 : 18;
  const ch = reqs.length <= 2 ? 26 : 35;
  const gap = 2;
  const x0 = Math.round((NOBLE_PX - (reqs.length * cw + (reqs.length - 1) * gap)) / 2);
  reqs.forEach(([col, n], i) => costChip(ctx, pal, x0 + i * (cw + gap), NOBLE_PX - 5 - ch, col, n, cw, ch));
  return c;
}

/** Top face of a gem token: coloured disc with a gem glyph; also used for the side tint. */
export function drawTokenTop(gem: Gem, pal: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas(TOKEN_PX, TOKEN_PX);
  const col = pal.gems[gem];
  px(ctx, 0, 0, TOKEN_PX, TOKEN_PX, shade(col, -0.45));
  // octagon-ish disc
  const r = 11;
  for (let y = 0; y < TOKEN_PX; y++)
    for (let x = 0; x < TOKEN_PX; x++) {
      const dx = x - 11.5;
      const dy = y - 11.5;
      const d = Math.max(Math.abs(dx), Math.abs(dy), (Math.abs(dx) + Math.abs(dy)) * 0.72);
      if (d <= r - 1) px(ctx, x, y, 1, 1, d > r - 3 ? shade(col, -0.2) : col);
    }
  drawGem(ctx, 8, 8, gem === 'black' ? '#8e87b8' : shade(col, 0.45), 1);
  px(ctx, 6, 6, 3, 1, shade(col, 0.6));
  return c;
}

/** Felt table with a faint pixel weave and a wooden rim. */
export function drawTable(pal: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas(64, 64);
  px(ctx, 0, 0, 64, 64, pal.table);
  for (let y = 0; y < 64; y += 2)
    for (let x = (y / 2) % 2 ? 0 : 2; x < 64; x += 4) {
      px(ctx, x, y, 1, 1, pal.tableDark);
      if ((x * 7 + y * 13) % 11 === 0) px(ctx, x + 1, y, 1, 1, shade(pal.table, 0.12));
    }
  return c;
}

export function drawWood(pal: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas(32, 16);
  px(ctx, 0, 0, 32, 16, pal.wood);
  for (let y = 0; y < 16; y += 4) px(ctx, 0, y, 32, 1, shade(pal.wood, -0.25));
  for (let i = 0; i < 20; i++) px(ctx, (i * 11) % 32, (i * 5) % 16, 3, 1, shade(pal.wood, 0.15));
  return c;
}

/** Small count badge for decks. */
export function drawCount(n: number, pal: Palette): HTMLCanvasElement {
  const label = String(n);
  const w = Math.max(14, textWidth(label, 1) + 6);
  const [c, ctx] = canvas(w, 11);
  px(ctx, 0, 0, w, 11, '#07050f');
  px(ctx, 1, 1, w - 2, 9, pal.surface);
  drawText(ctx, label, Math.floor((w - textWidth(label, 1)) / 2), 3, 1, '#ffffff');
  return c;
}

/** Cache of card textures; disposed with the scene. */
export class TextureCache {
  private map = new Map<string, THREE.CanvasTexture>();
  constructor(private pal: Palette) {}

  private get(key: string, make: () => HTMLCanvasElement): THREE.CanvasTexture {
    let t = this.map.get(key);
    if (!t) {
      t = pixelTexture(make());
      this.map.set(key, t);
    }
    return t;
  }
  card = (card: Card) => this.get(`c${card.id}`, () => drawCardFace(card, this.pal));
  back = (tier: 1 | 2 | 3) => this.get(`b${tier}`, () => drawCardBack(tier, this.pal));
  noble = (n: Noble) => this.get(`n${n.id}`, () => drawNobleFace(n, this.pal));
  token = (g: Gem) => this.get(`t${g}`, () => drawTokenTop(g, this.pal));
  table = () => this.get('table', () => drawTable(this.pal));
  wood = () => this.get('wood', () => drawWood(this.pal));
  count = (n: number) => this.get(`k${n}`, () => drawCount(n, this.pal));
  dispose() {
    this.map.forEach((t) => t.dispose());
    this.map.clear();
  }
}
