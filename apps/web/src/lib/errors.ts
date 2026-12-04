import { ApiError } from './api';
import { ActionRejected } from './socket';

const RULE_REASONS: Record<string, string> = {
  not_your_turn: "It's not your turn.",
  wrong_phase: 'Finish the pending step first (discard / choose a noble).',
  cannot_afford: "You can't afford that card yet.",
  color_unavailable: 'That gem pile is empty.',
  must_take_three_if_available: 'Take three different gems while three colors are available.',
  pile_too_small_for_two: 'A pile needs at least 4 gems to take two of the same color.',
  reserve_limit_reached: 'You already hold 3 reserved cards.',
  deck_empty: 'That deck is empty.',
  card_not_found: 'That card is no longer available.',
  invalid_discard: 'Discard exactly the number of gems you are over the limit.',
  noble_not_available: 'That noble is not available.',
  pass_not_allowed: 'You can still make a move, so you cannot pass.',
  duplicate_colors: 'Pick different colors.',
  too_many_colors: 'You can take at most three gems.',
  no_colors_chosen: 'Pick at least one gem.',
  game_over: 'The game is over.',
};

function humanizeReason(reason: string): string {
  const tag = reason.replace(/^invalid_action:\s*/, '').trim();
  const key = tag.replace(/[A-Z]/g, (c, i) => (i ? '_' : '') + c.toLowerCase()).replace(/\W+/g, '_');
  return RULE_REASONS[key] ?? RULE_REASONS[tag] ?? `That move is not allowed (${tag}).`;
}

/** Turn any API / WS failure into a short, player-facing sentence. */
export function describeError(e: unknown): string {
  if (e instanceof ActionRejected) {
    if (e.code === 'illegal_action') return humanizeReason(String(e.details?.reason ?? ''));
    if (e.code === 'not_your_turn') return RULE_REASONS.not_your_turn!;
    if (e.code === 'timeout') return 'Not connected — your move was not sent.';
    return e.message || 'Action rejected.';
  }
  if (e instanceof ApiError) {
    switch (e.code) {
      case 'network':
        return e.message;
      case 'already_in_room':
        return 'You are already in another room — leave it first.';
      case 'room_full':
        return 'That room is full.';
      case 'room_not_found':
        return 'Room not found. Check the code.';
      case 'not_enough_players':
        return 'You need at least 2 players to start.';
      case 'validation_failed': {
        const first = Object.values(e.details ?? {})[0];
        return Array.isArray(first) && first[0] ? String(first[0]) : 'Please check the form.';
      }
      default:
        return e.message || `Request failed (${e.code})`;
    }
  }
  return e instanceof Error ? e.message : 'Something went wrong.';
}
