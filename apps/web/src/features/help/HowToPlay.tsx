import { useCallback, useState } from 'react';
import { Badge, Button, ExampleBox, GemIcon, HelpSection, Icon, IconButton, Modal, PlainList, Stack, Text } from '../../design-system';
import { HAND_LIMIT, RESERVE_LIMIT } from '../../game/hints';
import { CostPips, MiniCard, NobleChip } from '../game/parts';
import type { Card, Noble } from '../../lib/protocol';

// Content mirrors docs/rules.md (crate casper-rules). Keep them in sync.
export const TARGET_SCORE = 15;
export { HAND_LIMIT, RESERVE_LIMIT };

/** The server's disconnect policy (from `welcome`), when known. */
export interface HelpLimits {
  reconnectGraceMs: number;
  abandonAfterMs: number;
}

export function formatSpan(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 90) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.round(s / 60);
  return `${m} minute${m === 1 ? '' : 's'}`;
}

const exampleCard: Card = { id: -1, tier: 1, bonus: 'green', points: 1, cost: [2, 1, 0, 0, 0] };
const exampleNoble: Noble = { id: -1, name: 'Baron Vale', points: 3, requirement: [0, 3, 3, 3, 0] };

function P({ children }: { children: React.ReactNode }) {
  return (
    <Text size="sm" tone="default" className="leading-relaxed">
      {children}
    </Text>
  );
}

/** The rules, short and visual. Pure content — the dialog frame is `HowToPlayDialog`. */
export function HowToPlayContent({ limits }: { limits?: HelpLimits | null }) {
  return (
    <Stack gap={5} data-testid="how-to-play-content">
      <HelpSection id="htp-goal" title="The goal">
        <P>
          Collect gems, buy cards and attract nobles. The first player to reach <b>{TARGET_SCORE} prestige points</b> triggers the end of the game — points come from cards and nobles.
        </P>
        <ExampleBox caption="Prestige points are printed on cards (top left) and nobles.">
          <MiniCard card={exampleCard} label="A card worth 1 point with a green discount" />
          <NobleChip noble={exampleNoble} />
        </ExampleBox>
      </HelpSection>

      <HelpSection id="htp-turn" title="Your turn: one action">
        <P>Each turn you do exactly one of these:</P>
        <PlainList className="text-sm" data-testid="htp-actions">
          <li>
            <Badge tone="info">1</Badge> Take gems
          </li>
          <li>
            <Badge tone="info">2</Badge> Buy a card
          </li>
          <li>
            <Badge tone="info">3</Badge> Reserve a card
          </li>
        </PlainList>
        <P>You can only pass when you truly have no other move.</P>
      </HelpSection>

      <HelpSection id="htp-gems" title="Taking gems">
        <P>
          Take <b>three different</b> colors, or <b>two of the same</b> color — but only if that pile still has at least 4 gems. If fewer than three colors are left in the bank you may take one or two. Gold can't be taken directly: you only get it by reserving a card.
        </P>
        <ExampleBox caption="Three different colors">
          <GemIcon gem="white" size={32} />
          <GemIcon gem="blue" size={32} />
          <GemIcon gem="green" size={32} />
        </ExampleBox>
        <ExampleBox caption="Two of one color (pile had 4 or more)">
          <GemIcon gem="red" size={32} />
          <GemIcon gem="red" size={32} />
        </ExampleBox>
        <P>
          You can hold at most <b>{HAND_LIMIT} gems</b> in total, gold included, at the end of your turn. If you have more, you choose which to put back.
        </P>
      </HelpSection>

      <HelpSection id="htp-buy" title="Buying cards">
        <P>
          Pay the cost in gems. Every card you own gives a <b>permanent discount</b> of its color, so later cards get cheaper. Missing gems are covered by gold automatically.
        </P>
        <ExampleBox caption="This card costs 2 white + 1 blue. You own one white card, so you pay only 1 white + 1 blue (the pips show what is left to pay).">
          <MiniCard card={exampleCard} discount={[1, 1, 0, 0, 0]} label="Card costing 2 white and 1 blue, with a white discount applied" />
          <CostPips cost={exampleCard.cost} remaining={[1, 1, 0, 0, 0]} />
        </ExampleBox>
      </HelpSection>

      <HelpSection id="htp-reserve" title="Reserving with gold">
        <P>
          Reserve a face-up card, or the top card of a deck (kept secret from the others). You get <b>1 gold</b> if any is left. Gold is a wildcard that pays for any color. You can hold up to <b>{RESERVE_LIMIT}</b> reserved cards and buy them on a later turn.
        </P>
        <ExampleBox caption="A hidden reserved card and the gold it earns">
          <MiniCard hidden tier={2} label="A hidden reserved card from the tier 2 deck" />
          <Icon name="plus" size={16} className="text-muted" />
          <GemIcon gem="gold" size={32} />
        </ExampleBox>
      </HelpSection>

      <HelpSection id="htp-nobles" title="Nobles (patrons)">
        <P>
          Each noble is worth <b>3 points</b>. At the end of your turn, if you own at least as many cards of each color as a noble asks for, they visit you automatically — no gems needed. Only one noble can visit per turn; if two qualify you pick.
        </P>
        <ExampleBox caption="This noble visits once you own at least 3 blue, 3 green and 3 red cards.">
          <NobleChip noble={exampleNoble} />
        </ExampleBox>
      </HelpSection>

      <HelpSection id="htp-end" title="End of the game">
        <P>
          When someone reaches {TARGET_SCORE} points, everyone still gets to finish the round so all players have the same number of turns. Then the most points wins. A tie goes to the player who bought <b>fewer cards</b>; still tied, the win is shared.
        </P>
      </HelpSection>

      <HelpSection id="htp-limits" title="Turn limits and leaving">
        <P>
          Closing the page does not forfeit — come back and you resume. {limits ? `Your seat is held for about ${formatSpan(limits.reconnectGraceMs)}; ` : 'Your seat is held for a short while; '}after that the table skips your turns (your gems and cards stay as they are). {limits ? `After about ${formatSpan(limits.abandonAfterMs)} away` : 'If you stay away much longer'} you forfeit: your gems return to the bank and your reserved cards leave the game. The server may also skip a turn that isn't taken in time.
        </P>
        <P>If every player is stuck and passes in a row, the game ends and is scored as usual.</P>
      </HelpSection>
    </Stack>
  );
}

export function HowToPlayDialog({ open, onClose, limits }: { open: boolean; onClose: () => void; limits?: HelpLimits | null }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="How to play"
      size="lg"
      testId="how-to-play"
      footer={
        <Button block onClick={onClose} data-testid="how-to-play-done">
          Got it
        </Button>
      }
    >
      <HowToPlayContent limits={limits} />
    </Modal>
  );
}

/** A button (or compact icon button) that opens the How to play dialog. Owns its open state. */
export function HowToPlayButton({ variant = 'button', size = 'lg', block, limits }: { variant?: 'button' | 'icon'; size?: 'md' | 'lg'; block?: boolean; limits?: HelpLimits | null }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      {variant === 'icon' ? (
        <IconButton icon="info" label="How to play" variant="ghost" onClick={() => setOpen(true)} data-testid="how-to-play-button" />
      ) : (
        <Button variant="secondary" icon="info" size={size} block={block} onClick={() => setOpen(true)} data-testid="how-to-play-button" aria-haspopup="dialog">
          How to play
        </Button>
      )}
      <HowToPlayDialog open={open} onClose={close} limits={limits} />
    </>
  );
}
