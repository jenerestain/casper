import { Box, Button, Card, Icon, Inline, Stack, Text, ToggleTile, gemLabel } from '../../design-system';
import type { GameState, PublicGameState } from '../../lib/protocol';
import { affordability, bonuses, discardNeeded, discountedCost, gemSelectionHint, gemsToAction, mustPass, RESERVE_LIMIT } from '../../game/hints';
import { BonusCounts, CostPips, GemCounts, MiniCard } from './parts';
import { GemBar } from './GemBar';
import type { GameCtl } from './useGameController';

export function ActionDock({ ctl, view, game, lastEvent, turnName, over, onOpenHand, compactHand, compact = false }: { ctl: GameCtl; view: PublicGameState; game: GameState; lastEvent: string | null; turnName: string | null; over: boolean; onOpenHand: () => void; compactHand: boolean; compact?: boolean }) {
  const { me, selection, myTurn, phase } = ctl;
  const bank = view.bank;
  const myBonus = me ? bonuses(me) : null;
  const sel = selection;
  const picked = sel.kind === 'gems' ? sel.colors : [];

  let guidance: string;
  if (over) guidance = game.status === 'abandoned' ? 'Game abandoned.' : 'Game over.';
  else if (!me) guidance = 'Spectating.';
  else if (!myTurn) guidance = `Waiting for ${turnName ?? 'the other player'}… You can tap cards to look at them.`;
  else if (phase === 'discard') guidance = `Too many gems — discard ${discardNeeded(me.tokens)}.`;
  else if (phase === 'choose_noble') guidance = 'Choose a noble.';
  else if (sel.kind === 'gems') guidance = gemSelectionHint(sel.colors, bank);
  else if (sel.kind === 'card') {
    if (sel.from === 'reserved') {
      const a = affordability(sel.card, me.tokens, myBonus!);
      guidance = a.affordable ? 'You can buy this reserved card.' : `Can't afford yet — ${a.missing} more gem${a.missing === 1 ? '' : 's'} needed.`;
    } else {
      const a = affordability(sel.card, me.tokens, myBonus!);
      guidance = a.affordable ? `You can buy this card${a.goldUsed ? ` (using ${a.goldUsed} gold)` : ''}, or reserve it.` : `Can't afford yet — ${a.missing} more gem${a.missing === 1 ? '' : 's'} needed. You can reserve it.`;
    }
  } else if (sel.kind === 'deck') guidance = `Reserve the top card of the tier ${sel.tier} deck (blind).`;
  else guidance = 'Your move: tap gems to take, or a card to buy / reserve.';

  const canPass = myTurn && phase === 'main' && me ? mustPass(view, me) : false;
  const action = gemsToAction(picked, bank);

  return (
    <Box p={compact ? 2 : 3} className="safe-bottom shrink-0 border-t-2 border-line bg-surface" data-testid="action-dock">
      <Stack gap={compact ? 1 : 2}>
        {lastEvent ? (
          <Text size="2xs" tone="faint" truncate data-testid="last-event">
            Last: {lastEvent}
          </Text>
        ) : null}
        <Text size="sm" tone={myTurn && !over ? 'accent' : 'muted'} aria-live="polite" data-testid="guidance" className={compact ? 'leading-snug' : 'min-h-9 leading-snug'}>
          {guidance}
        </Text>

        {myTurn && phase === 'main' && me ? (
          <>
            {sel.kind === 'card' ? (
              <Inline gap={3} align="center">
                <MiniCard card={sel.card} discount={discountedCost(sel.card, myBonus!)} />
                <Stack gap={1} className="min-w-0 flex-1">
                  <Text size="xs" tone="muted">
                    Tier {sel.card.tier} · {sel.card.points} pts · {gemLabel(sel.card.bonus)} discount
                  </Text>
                  <CostPips cost={sel.card.cost} remaining={discountedCost(sel.card, myBonus!)} />
                </Stack>
              </Inline>
            ) : (
              <GemBar ctl={ctl} bank={bank} picked={picked} />
            )}
            <Inline gap={2} wrap>
              {sel.kind === 'gems' ? (
                <>
                  <Button variant="primary" className="flex-1" disabled={!action} loading={ctl.busy} onClick={() => void ctl.confirmGems()} data-testid="confirm-gems">
                    Take {picked.length === 2 && picked[0] === picked[1] ? '2' : picked.length || ''} gems
                  </Button>
                  <Button variant="ghost" onClick={ctl.clear}>Clear</Button>
                </>
              ) : null}
              {sel.kind === 'card' ? (
                <>
                  <Button variant="accent" className="flex-1" disabled={!affordability(sel.card, me.tokens, myBonus!).affordable} loading={ctl.busy} onClick={() => void ctl.send({ type: sel.from === 'reserved' ? 'purchase_reserved' : 'purchase_visible', card: sel.card.id })} data-testid="buy-card">
                    Buy
                  </Button>
                  {sel.from === 'board' ? (
                    <Button variant="secondary" className="flex-1" disabled={me.reserved.length >= RESERVE_LIMIT} loading={ctl.busy} onClick={() => void ctl.send({ type: 'reserve_visible', card: sel.card.id })} data-testid="reserve-card">
                      Reserve
                    </Button>
                  ) : null}
                  <Button variant="ghost" onClick={ctl.clear}>Cancel</Button>
                </>
              ) : null}
              {sel.kind === 'deck' ? (
                <>
                  <Button variant="secondary" className="flex-1" disabled={me.reserved.length >= RESERVE_LIMIT || (view.deck_counts[sel.tier - 1] ?? 0) === 0} loading={ctl.busy} onClick={() => void ctl.send({ type: 'reserve_deck', tier: sel.tier })} data-testid="reserve-deck">
                    Reserve from deck {sel.tier}
                  </Button>
                  <Button variant="ghost" onClick={ctl.clear}>Cancel</Button>
                </>
              ) : null}
              {sel.kind === 'none' && canPass ? (
                <Button variant="secondary" icon="skip" loading={ctl.busy} onClick={() => void ctl.send({ type: 'pass' })} data-testid="pass-button">
                  Pass turn
                </Button>
              ) : null}
            </Inline>
          </>
        ) : null}

        {me ? (
          compactHand ? (
            <ToggleTile pressed={false} aria-pressed={undefined} onClick={onOpenHand} className="!flex-row justify-between gap-2" data-testid="hand-summary" aria-label="Open your hand">
              <GemCounts tokens={me.tokens} size={16} />
              <Inline gap={2}>
                <Icon name="star" size={16} className="text-warning" />
                <span className="font-pixel text-xs">{me.prestige}</span>
                <Icon name="hand" size={16} className="text-muted" />
                <span className="font-pixel text-2xs">{me.reserved.length}</span>
              </Inline>
            </ToggleTile>
          ) : (
            <Card tone="raised" padding={3}>
              <Inline justify="between" wrap>
                <GemCounts tokens={me.tokens} size={20} />
                <BonusCounts bonuses={myBonus!} />
              </Inline>
            </Card>
          )
        ) : null}
      </Stack>
    </Box>
  );
}

