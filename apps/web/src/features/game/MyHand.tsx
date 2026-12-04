import { Heading, Inline, Stack, Text } from '../../design-system';
import type { PublicGameState } from '../../lib/protocol';
import { bonuses, discountedCost, RESERVE_LIMIT, tokenTotal } from '../../game/hints';
import { BonusCounts, GemCounts, MiniCard, NobleChip } from './parts';
import type { GameCtl } from './useGameController';

export function MyHand({ ctl, view }: { ctl: GameCtl; view: PublicGameState }) {
  const me = ctl.me!;
  const b = bonuses(me);
  const total = tokenTotal(me.tokens);
  return (
    <Stack gap={4} data-testid="my-hand">
      <Stack gap={2}>
        <Inline justify="between">
          <Heading level={4} tone="muted">Gems</Heading>
          <Text size="xs" tone={total > 10 ? 'danger' : 'faint'}>{total}/10</Text>
        </Inline>
        <GemCounts tokens={me.tokens} size={24} />
      </Stack>
      <Stack gap={2}>
        <Heading level={4} tone="muted">Discounts (cards owned)</Heading>
        <BonusCounts bonuses={b} />
      </Stack>
      <Stack gap={2}>
        <Heading level={4} tone="muted">Reserved ({me.reserved.length}/{RESERVE_LIMIT})</Heading>
        {me.reserved.length === 0 ? (
          <Text size="xs" tone="faint">Nothing reserved. Reserving gives you a gold gem and holds a card for later.</Text>
        ) : (
          <Inline gap={2} wrap>
            {me.reserved.map((r, i) => (
              <MiniCard key={r.card?.id ?? `h${i}`} card={r.card} tier={r.tier} hidden={!r.card} selected={ctl.selection.kind === 'card' && ctl.selection.card.id === r.card?.id} onClick={r.card && ctl.myTurn && ctl.phase === 'main' ? () => ctl.selectReserved(r.card!) : undefined} discount={r.card ? discountedCost(r.card, b) : undefined} />
            ))}
          </Inline>
        )}
      </Stack>
      <Stack gap={2}>
        <Heading level={4} tone="muted">Nobles</Heading>
        {me.nobles.length === 0 ? (
          <Text size="xs" tone="faint">None yet.</Text>
        ) : (
          <Inline gap={2} wrap>{me.nobles.map((n) => <NobleChip key={n.id} noble={n} />)}</Inline>
        )}
      </Stack>
      <Text size="xs" tone="faint">Prestige: <b className="text-text">{me.prestige}</b> · target {view.config.target_score}</Text>
    </Stack>
  );
}
