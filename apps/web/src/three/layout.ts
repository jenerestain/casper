// Board layout in world units (x right, z toward the camera). Everything is on the snap grid.
import { snap } from './pixel';

export const CARD_W = 1;
export const CARD_H = 1.375; // 11/8
export const CARD_T = 0.0625; // thickness
export const COL_STEP = 1.125; // 1/8 unit between cards (tight: phones need every pixel)
export const ROW_STEP = 1.5;
export const NOBLE = 1;
export const GEM_STEP = 1.0;
export const COLS = 5; // deck + 4 face-up cards

export interface Vec2 {
  x: number;
  z: number;
}

const startX = (-(COLS - 1) * COL_STEP) / 2;

export const deckPos = (tier: 1 | 2 | 3): Vec2 => ({ x: snap(startX), z: tierZ(tier) });
export const cardPos = (tier: 1 | 2 | 3, slot: number): Vec2 => ({ x: snap(startX + (slot + 1) * COL_STEP), z: tierZ(tier) });

function tierZ(tier: 1 | 2 | 3): number {
  // tier 3 at the back (top of the screen), tier 1 nearest the camera
  return snap((2 - tier) * ROW_STEP);
}

export const NOBLE_Z = snap(-ROW_STEP - CARD_H / 2 - 0.125 - NOBLE / 2);
export const nobleXs = (n: number): number[] => Array.from({ length: n }, (_, i) => snap((i - (n - 1) / 2) * COL_STEP));
export const GEM_Z = snap(ROW_STEP + 1.25);
export const gemX = (i: number): number => snap((i - 2.5) * GEM_STEP + 0);

/** Overall extent of everything on the table (for camera fitting). */
export const BOARD_BOUNDS = {
  minX: -(COLS * COL_STEP) / 2 - 0.25,
  maxX: (COLS * COL_STEP) / 2 + 0.25,
  minZ: NOBLE_Z - NOBLE / 2 - 0.125,
  maxZ: GEM_Z + 0.7,
};

/** Phones: the gem bank lives in the DOM gem bar, so the 3D table drops its token row and the cards get that space. */
export const COMPACT_BOUNDS = { minX: BOARD_BOUNDS.minX + 0.2, maxX: BOARD_BOUNDS.maxX - 0.2, minZ: BOARD_BOUNDS.minZ, maxZ: tierZ(1) + CARD_H / 2 + 0.25 };

/** width / depth of the board extent (used to size a scrollable canvas). */
export const boardAspect = (b = BOARD_BOUNDS): number => (b.maxX - b.minX) / (b.maxZ - b.minZ);

/** Distance a perspective camera must be from the board so it fits `aspect`, at a given pitch. */
export function fitDistance(aspect: number, fovDeg: number, pitchDeg: number, b = BOARD_BOUNDS, margin = 1.2): number {
  const w = b.maxX - b.minX;
  const d = b.maxZ - b.minZ;
  const pitch = (pitchDeg * Math.PI) / 180;
  const tanV = Math.tan((fovDeg * Math.PI) / 360);
  const projectedH = d * Math.sin(pitch) + 0.6 * Math.cos(pitch);
  const byH = projectedH / (2 * tanV);
  const byW = w / (2 * tanV * aspect);
  // add a little room for perspective foreshortening of the near edge
  return Math.max(byH, byW) * margin;
}

/** Where tokens/cards fly to for a seat: me at the bottom edge, opponents along the top. */
export function seatAnchor(seat: number, mySeat: number | null, playerCount: number): Vec2 {
  if (mySeat !== null && seat === mySeat) return { x: 0, z: snap(BOARD_BOUNDS.maxZ + 2) };
  const others = Array.from({ length: playerCount }, (_, i) => i).filter((s) => s !== mySeat);
  const i = Math.max(0, others.indexOf(seat));
  const xs = nobleXs(others.length).map((x) => x * 1.6);
  return { x: snap(xs[i] ?? 0), z: snap(BOARD_BOUNDS.minZ - 2) };
}
