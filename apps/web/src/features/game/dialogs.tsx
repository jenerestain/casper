import { useMemo, useState } from 'react';
import { Badge, Button, GemIcon, IconButton, Inline, Modal, Stack, Text, Heading, Divider, gemLabel } from '../../design-system';
import { GEMS, emptyTokens, type Gem, type Noble, type PublicGameState, type Tokens } from '../../lib/protocol';
import { discardNeeded, tokenTotal } from '../../game/hints';
import { NobleChip, CostPips } from './parts';

interface DiscardProps {
  tokens: Tokens;
  busy: boolean;
  onConfirm: (tokens: Tokens) => void;
}

/** Mandatory: the hand is over the 10-gem limit. Pick exactly the excess to return. */
export function DiscardModal({ open, ...props }: DiscardProps & { open: boolean }) {
  return open ? <DiscardPicker {...props} /> : null;
}

function DiscardPicker({ tokens, busy, onConfirm }: DiscardProps) {
  const need = discardNeeded(tokens);
  const [sel, setSel] = useState<Tokens>(emptyTokens());
  const chosen = tokenTotal(sel);
  const bump = (g: Gem, d: number) => setSel((s) => ({ ...s, [g]: Math.max(0, Math.min(tokens[g], s[g] + d)) }));
  return (
    <Modal open title="Too many gems" dismissible={false} testId="discard-modal" footer={<Button block size="lg" disabled={chosen !== need} loading={busy} onClick={() => onConfirm(sel)}>Discard {need}</Button>}>
      <Stack gap={4}>
        <Text tone="muted">You may hold at most 10 gems. Return exactly <b className="text-text">{need}</b>.</Text>
        <Stack gap={2}>
          {GEMS.filter((g) => tokens[g] > 0).map((g) => (
            <Inline key={g} justify="between" data-testid={`discard-row-${g}`}>
              <Inline gap={2}>
                <GemIcon gem={g} size={24} />
                <Text weight="bold">{gemLabel(g)}</Text>
                <Text tone="faint" size="xs">have {tokens[g]}</Text>
              </Inline>
              <Inline gap={2}>
                <IconButton icon="minus" label={`Fewer ${g}`} onClick={() => bump(g, -1)} disabled={sel[g] === 0} />
                <span className="w-6 text-center font-pixel text-sm" data-testid={`discard-count-${g}`}>{sel[g]}</span>
                <IconButton icon="plus" label={`More ${g}`} onClick={() => bump(g, 1)} disabled={sel[g] >= tokens[g] || chosen >= need} />
              </Inline>
            </Inline>
          ))}
        </Stack>
        <Text size="xs" tone={chosen === need ? 'success' : 'warning'}>{chosen}/{need} selected</Text>
      </Stack>
    </Modal>
  );
}

export function NobleChoiceModal({ open, options, view, busy, onChoose }: { open: boolean; options: number[]; view: PublicGameState; busy: boolean; onChoose: (id: number) => void }) {
  const nobles = useMemo(() => view.nobles.filter((n) => options.includes(n.id)), [view.nobles, options]);
  return (
    <Modal open={open} title="A noble visits" dismissible={false} testId="noble-modal">
      <Stack gap={4}>
        <Text tone="muted">Several nobles qualify. Choose one to join you (+3 prestige).</Text>
        <Stack gap={3}>
          {nobles.map((n) => (
            <Button key={n.id} variant="secondary" block loading={busy} onClick={() => onChoose(n.id)} className="!h-auto !py-3" data-testid={`choose-noble-${n.id}`}>
              <Inline gap={3}>
                <span>{n.name}</span>
                <CostPips cost={n.requirement} />
              </Inline>
            </Button>
          ))}
        </Stack>
      </Stack>
    </Modal>
  );
}

export function NobleInspectModal({ noble, onClose }: { noble: Noble | undefined; onClose: () => void }) {
  return (
    <Modal open={!!noble} onClose={onClose} title={noble?.name ?? 'Noble'}>
      {noble ? (
        <Stack gap={3} align="center">
          <NobleChip noble={noble} />
          <Text tone="muted" size="sm" className="text-center">
            Visits automatically at the end of your turn once you own cards (bonuses) matching all of these. Worth {noble.points} prestige.
          </Text>
        </Stack>
      ) : null}
    </Modal>
  );
}

export interface ResultRow {
  seat: number;
  name: string;
  prestige: number;
  cards: number;
  nobles: number;
  winner: boolean;
  you: boolean;
}

export function ResultsModal({ open, rows, abandoned, onClose, onLobby }: { open: boolean; rows: ResultRow[]; abandoned: boolean; onClose: () => void; onLobby: () => void }) {
  const winners = rows.filter((r) => r.winner);
  const iWon = winners.some((w) => w.you);
  return (
    <Modal open={open} onClose={onClose} title={abandoned ? 'Game abandoned' : iWon ? 'Victory!' : 'Game over'} testId="results-modal" footer={<Stack gap={2}><Button block size="lg" onClick={onLobby}>Back to lobby</Button><Button block variant="ghost" onClick={onClose}>View table</Button></Stack>}>
      <Stack gap={4}>
        {abandoned ? (
          <Text tone="muted">Everyone left, so the game was abandoned.</Text>
        ) : (
          <Heading level={3} tone="accent">
            {winners.length > 1 ? 'Shared win: ' : 'Winner: '}
            {winners.map((w) => w.name).join(', ')}
          </Heading>
        )}
        <Divider />
        <Stack gap={2} data-testid="results-table">
          {[...rows].sort((a, b) => b.prestige - a.prestige).map((r) => (
            <Inline key={r.seat} justify="between" className="rounded-md bg-surface-2 p-2">
              <Inline gap={2}>
                {r.winner ? <Badge tone="success">win</Badge> : null}
                <Text weight="bold">{r.name}</Text>
                {r.you ? <Badge tone="primary">you</Badge> : null}
              </Inline>
              <Text size="xs" tone="muted">{r.prestige} pts · {r.cards} cards · {r.nobles} nobles</Text>
            </Inline>
          ))}
        </Stack>
      </Stack>
    </Modal>
  );
}
