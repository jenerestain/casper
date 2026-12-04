import { GemIcon, Inline, StaticTile, ToggleTile, gemLabel } from '../../design-system';
import { COLORS, type Color, type Tokens } from '../../lib/protocol';
import type { GameCtl } from './useGameController';

export function GemBar({ ctl, bank, picked }: { ctl: GameCtl; bank: Tokens; picked: Color[] }) {
  return (
    <Inline gap={2} justify="between" data-testid="gem-bar" role="group" aria-label="Gem bank">
      {COLORS.map((c) => {
        const n = picked.filter((x) => x === c).length;
        return (
          <ToggleTile
            key={c}
            pressed={n > 0}
            badge={n}
            disabled={bank[c] <= 0}
            aria-label={`${gemLabel(c)} gem, ${bank[c]} in bank${n ? `, ${n} selected` : ''}`}
            data-testid={`gem-${c}`}
            onClick={() => ctl.toggleColor(c)}
            className="flex-1"
          >
            <GemIcon gem={c} size={24} label={false} />
            <span className="font-pixel text-2xs tabular-nums">{bank[c]}</span>
          </ToggleTile>
        );
      })}
      <StaticTile className="flex-1" title="Gold (joker) — gained by reserving" aria-label={`Gold, ${bank.gold} in bank`}>
        <GemIcon gem="gold" size={24} label={false} />
        <span className="font-pixel text-2xs tabular-nums">{bank.gold}</span>
      </StaticTile>
    </Inline>
  );
}
