// Scripted demo game for the logged-out landing page.
//
// A tiny, deterministic "replay" of a two-player table that feeds the *real* Three.js board with
// hand-written public game states — no network, no WebSocket, no rules engine. It only has to be
// plausible and self-consistent (token counts are conserved, costs/discounts are honoured); the
// authoritative rules live in `crates/rules` and docs/rules.md.
import { COLORS, GEMS, emptyTokens, type Card, type Color, type GameState, type Gem, type Noble, type PublicGameState, type PublicPlayer, type RuleEvent, type Tokens } from '../lib/protocol';

export type DemoStep =
  | { kind: 'take3'; seat: number; colors: Color[]; caption: string }
  | { kind: 'take2'; seat: number; color: Color; caption: string }
  | { kind: 'buy'; seat: number; card: number; caption: string }
  | { kind: 'reserve'; seat: number; card: number; caption: string }
  | { kind: 'reserveDeck'; seat: number; tier: 1 | 2 | 3; caption: string };

export interface DemoFrame {
  view: PublicGameState;
  events: RuleEvent[];
  /** what just happened (shown under the board); the first frame introduces the table */
  caption: string;
  /** frame index; used as the scene "version" */
  index: number;
}

export const DEMO_NAMES = ['You', 'Mika'] as const;

const card = (id: number, tier: 1 | 2 | 3, bonus: Color, points: number, cost: [number, number, number, number, number]): Card => ({ id, tier, bonus, points, cost });

// cost order: white, blue, green, red, black
const BOARD: [Card[], Card[], Card[]] = [
  [card(101, 1, 'black', 0, [1, 1, 1, 0, 0]), card(102, 1, 'green', 0, [0, 2, 0, 2, 0]), card(103, 1, 'blue', 0, [0, 0, 0, 2, 1]), card(104, 1, 'red', 1, [0, 0, 4, 0, 0])],
  [card(201, 2, 'red', 2, [0, 0, 3, 5, 0]), card(202, 2, 'white', 2, [0, 5, 0, 0, 3]), card(203, 2, 'green', 1, [3, 2, 0, 0, 2]), card(204, 2, 'blue', 2, [0, 3, 0, 0, 5])],
  [card(301, 3, 'black', 4, [3, 0, 0, 6, 3]), card(302, 3, 'white', 4, [0, 0, 0, 7, 0]), card(303, 3, 'blue', 3, [3, 3, 5, 3, 0]), card(304, 3, 'green', 5, [3, 0, 7, 0, 0])],
];
/** cards that slide into an emptied slot, in order, per tier */
const QUEUE: [Card[], Card[], Card[]] = [
  [card(105, 1, 'white', 0, [0, 1, 2, 1, 1]), card(106, 1, 'blue', 0, [1, 0, 1, 3, 0]), card(107, 1, 'red', 0, [2, 0, 0, 0, 2])],
  [card(205, 2, 'black', 2, [5, 0, 0, 0, 0]), card(206, 2, 'red', 1, [2, 3, 0, 0, 2])],
  [card(305, 3, 'red', 4, [0, 0, 6, 3, 3])],
];
const NOBLES: Noble[] = [
  { id: 1, name: 'Countess Mire', points: 3, requirement: [4, 4, 0, 0, 0] },
  { id: 2, name: 'Baron Vale', points: 3, requirement: [0, 3, 3, 3, 0] },
  { id: 3, name: 'Lady Orrin', points: 3, requirement: [0, 0, 0, 4, 4] },
];
/** the face-down card Mika reserves from the tier-3 deck (never shown) */
const SECRET_CARD = 399;

export const DEMO_STEPS: readonly DemoStep[] = [
  { kind: 'take3', seat: 0, colors: ['white', 'blue', 'green'], caption: 'You take three different gems.' },
  { kind: 'take2', seat: 1, color: 'red', caption: 'Mika takes two red — allowed because the pile held 4 or more.' },
  { kind: 'buy', seat: 0, card: 101, caption: 'You buy a card with your gems. It is now a permanent discount.' },
  { kind: 'reserveDeck', seat: 1, tier: 3, caption: 'Mika reserves a hidden top card of a deck and gets a gold gem.' },
  { kind: 'take2', seat: 0, color: 'white', caption: 'You take two white.' },
  { kind: 'buy', seat: 1, card: 103, caption: 'Mika buys a card, using gold as a wildcard for the missing black.' },
  { kind: 'reserve', seat: 0, card: 202, caption: 'You reserve a face-up card for later and take a gold gem.' },
];

export const DEMO_INTRO = 'A table of Casper. Gems, cards and nobles — here is how a few turns go.';

const sumTokens = (t: Tokens) => GEMS.reduce((n, g) => n + t[g], 0);
const prestige = (p: PublicPlayer) => p.purchased.reduce((n, c) => n + c.points, 0) + p.nobles.reduce((n, x) => n + x.points, 0);

function cloneView(v: PublicGameState): PublicGameState {
  return structuredClone(v);
}

export function initialDemoView(): PublicGameState {
  const bank = { ...emptyTokens(), white: 4, blue: 4, green: 4, red: 4, black: 4, gold: 5 };
  const player = (id: number): PublicPlayer => ({ id, tokens: emptyTokens(), purchased: [], reserved: [], nobles: [], prestige: 0 });
  return {
    config: { player_count: 2, target_score: 15 },
    viewer: 0,
    players: [player(0), player(1)],
    bank,
    deck_counts: [36, 26, 16],
    board: [BOARD[0].map((c) => ({ ...c })), BOARD[1].map((c) => ({ ...c })), BOARD[2].map((c) => ({ ...c }))],
    nobles: NOBLES.map((n) => ({ ...n })),
    current: 0,
    phase: { type: 'main' },
    final_round: false,
    turn_count: 0,
    winners: [],
  };
}

/** Applies one scripted step. Throws if the script is inconsistent (guarded by unit tests). */
export function applyDemoStep(prev: PublicGameState, step: DemoStep, queue: [Card[], Card[], Card[]]): { view: PublicGameState; events: RuleEvent[] } {
  const v = cloneView(prev);
  const me = v.players[step.seat]!;
  const events: RuleEvent[] = [];
  const take = (g: Gem, n: number, into: Tokens) => {
    if (v.bank[g] < n) throw new Error(`bank has no ${g}`);
    v.bank[g] -= n;
    into[g] += n;
  };
  const refill = (tier: 1 | 2 | 3, slot: number) => {
    const next = queue[tier - 1]!.shift();
    v.deck_counts[tier - 1]! -= 1;
    v.board[tier - 1]![slot] = next ?? null;
  };
  const find = (id: number) => {
    for (const tier of [1, 2, 3] as const) {
      const slot = v.board[tier - 1]!.findIndex((c) => c?.id === id);
      if (slot >= 0) return { tier, slot, card: v.board[tier - 1]![slot]! };
    }
    throw new Error(`card ${id} is not face up`);
  };

  switch (step.kind) {
    case 'take3': {
      if (new Set(step.colors).size !== 3) throw new Error('three different colours');
      const got = emptyTokens();
      for (const c of step.colors) {
        take(c, 1, me.tokens);
        got[c] = 1;
      }
      events.push({ type: 'took_tokens', player: step.seat, tokens: got });
      break;
    }
    case 'take2': {
      if (v.bank[step.color] < 4) throw new Error('a pile needs 4+ to take two');
      const got = emptyTokens();
      take(step.color, 2, me.tokens);
      got[step.color] = 2;
      events.push({ type: 'took_tokens', player: step.seat, tokens: got });
      break;
    }
    case 'reserve':
    case 'reserveDeck': {
      if (me.reserved.length >= 3) throw new Error('reserve limit');
      const got = emptyTokens();
      if (step.kind === 'reserve') {
        const f = find(step.card);
        me.reserved.push({ tier: f.tier, card: f.card });
        refill(f.tier, f.slot);
        events.push({ type: 'reserved', player: step.seat, card: step.card });
      } else {
        me.reserved.push({ tier: step.tier, card: null });
        v.deck_counts[step.tier - 1]! -= 1;
        events.push({ type: 'reserved', player: step.seat, card: SECRET_CARD });
      }
      if (v.bank.gold > 0) {
        take('gold', 1, me.tokens);
        got.gold = 1;
      }
      events.push({ type: 'took_tokens', player: step.seat, tokens: got });
      break;
    }
    case 'buy': {
      const f = find(step.card);
      const bonus = (c: Color) => me.purchased.filter((p) => p.bonus === c).length;
      const pay = emptyTokens();
      let gold = 0;
      COLORS.forEach((c, i) => {
        const need = Math.max(0, f.card.cost[i]! - bonus(c));
        const have = Math.min(need, me.tokens[c]);
        pay[c] = have;
        gold += need - have;
      });
      if (gold > me.tokens.gold) throw new Error('cannot afford');
      pay.gold = gold;
      for (const g of GEMS) {
        me.tokens[g] -= pay[g];
        v.bank[g] += pay[g];
      }
      me.purchased.push(f.card);
      refill(f.tier, f.slot);
      events.push({ type: 'purchased', player: step.seat, card: step.card, payment: pay });
      break;
    }
  }
  for (const p of v.players) p.prestige = prestige(p);
  v.current = (step.seat + 1) % v.players.length;
  v.turn_count += 1;
  return { view: v, events };
}

/** All frames of the loop: frame 0 is the fresh table, then one frame per scripted step. */
export function buildDemoFrames(): DemoFrame[] {
  const queue: [Card[], Card[], Card[]] = [QUEUE[0].map((c) => ({ ...c })), QUEUE[1].map((c) => ({ ...c })), QUEUE[2].map((c) => ({ ...c }))];
  let view = initialDemoView();
  const frames: DemoFrame[] = [{ view, events: [], caption: DEMO_INTRO, index: 0 }];
  DEMO_STEPS.forEach((step, i) => {
    const r = applyDemoStep(view, step, queue);
    view = r.view;
    frames.push({ view, events: r.events, caption: step.caption, index: i + 1 });
  });
  return frames;
}

/** The shape `BoardCanvas` expects, built from a demo frame. */
export function demoGameState(f: DemoFrame): GameState {
  return {
    game_id: 'demo',
    version: f.index + 1,
    status: 'playing',
    reason: 'action',
    you_seat: 0,
    turn_seat: f.view.current,
    seats: ['demo-you', 'demo-mika'],
    view: f.view,
    events: f.events,
    actor_seat: null,
    action_id: null,
    winners: null,
  };
}

export const totalTokens = (v: PublicGameState): number => sumTokens(v.bank) + v.players.reduce((n, p) => n + sumTokens(p.tokens), 0);
