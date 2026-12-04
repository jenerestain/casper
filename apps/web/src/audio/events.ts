// Pure mapping from server facts to sound effects (no audio, no state).
import type { RuleEvent } from '../lib/protocol';
import type { SoundName } from './sounds';

const MAX_PER_BATCH = 4;

/**
 * Sounds for the rule events of one `game.state` transition, in order.
 * - everyone hears the shared game events (gems, reserve, purchase, reveal, noble, final round)
 * - `yourTurn` only for the seat whose turn just started; `win` / `lose` only for seated players
 * - a game-ending batch never adds `yourTurn`
 */
export function soundsForGameEvents(events: RuleEvent[], mySeat: number | null): SoundName[] {
  const out: SoundName[] = [];
  const ended = events.some((e) => e.type === 'game_ended');
  for (const e of events) {
    switch (e.type) {
      case 'took_tokens':
        out.push('take');
        break;
      case 'reserved':
        out.push('reserve');
        break;
      case 'purchased':
        out.push('purchase');
        break;
      case 'card_revealed':
        out.push('reveal');
        break;
      case 'noble_visited':
        out.push('noble');
        break;
      case 'final_round_triggered':
        out.push('finalRound');
        break;
      case 'forfeited':
        out.push('left');
        break;
      case 'turn_started':
        if (!ended && mySeat !== null && Number(e.player) === mySeat) out.push('yourTurn');
        break;
      case 'game_ended': {
        if (mySeat === null) break;
        const winners = Array.isArray(e.winners) ? (e.winners as unknown[]).map(Number) : [];
        out.push(winners.includes(mySeat) ? 'win' : 'lose');
        break;
      }
      default:
        break;
    }
  }
  // collapse immediate repeats (e.g. two reveals) and cap the pile-up
  const dedup = out.filter((s, i) => s !== out[i - 1]);
  return dedup.slice(0, MAX_PER_BATCH);
}
