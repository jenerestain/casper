// Scripted demo game for the logged-out landing page.
//
// A *recording* of real engine output: `demo-data/script.json` is a fixed starting state plus seven
// actions, and `demo-data/frames.json` is what `casper_rules::apply` produced for them (public view
// for seat 0 and the redacted event stream, exactly as the server would send it). The Rust test
// `crates/rules/tests/demo_script.rs` replays the script and fails if the recording drifts, so
// nothing here re-implements the rules. Only the captions are written by hand.
import { GEMS, type GameState, type PublicGameState, type RuleEvent, type Tokens } from '../lib/protocol';
import recorded from './demo-data/frames.json';

export interface DemoFrame {
  view: PublicGameState;
  events: RuleEvent[];
  /** what just happened (shown under the board); the first frame introduces the table */
  caption: string;
  /** frame index; used as the scene "version" */
  index: number;
  /** seat that played the move that led to this frame; null for the fresh table */
  actor: number | null;
}

export const DEMO_NAMES = ['You', 'Mika'] as const;

export const DEMO_INTRO = 'A table of Casper. Gems, cards and nobles — here is how a few turns go.';

/** One caption per recorded move, in order (see `script.json`). */
export const DEMO_CAPTIONS: readonly string[] = [
  'You take three different gems.',
  'Mika takes two red — allowed because the pile held 4 or more.',
  'You buy a card with your gems. It is now a permanent discount.',
  'Mika reserves a hidden top card of a deck and gets a gold gem.',
  'You take two white.',
  'Mika buys a card, using gold as a wildcard for the missing black.',
  'You reserve a face-up card for later and take a gold gem.',
];

interface Recorded {
  actor: number | null;
  view: PublicGameState;
  events: RuleEvent[];
}

/** All frames of the loop: frame 0 is the fresh table, then one frame per recorded move. */
export function buildDemoFrames(): DemoFrame[] {
  return (recorded as unknown as Recorded[]).map((f, index) => ({ view: f.view, events: f.events, actor: f.actor, index, caption: index === 0 ? DEMO_INTRO : (DEMO_CAPTIONS[index - 1] ?? '') }));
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
    actor_seat: f.actor,
    action_id: null,
    winners: null,
  };
}

export const totalTokens = (v: PublicGameState): number => {
  const sum = (t: Tokens) => GEMS.reduce((n, g) => n + t[g], 0);
  return sum(v.bank) + v.players.reduce((n, p) => n + sum(p.tokens), 0);
};
