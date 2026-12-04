import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  GemIcon,
  Heading,
  Icon,
  IconButton,
  Inline,
  Modal,
  Sheet,
  Stack,
  Tabs,
  Text,
  cx,
  gemLabel,
  useToast,
} from '../../design-system';
import { useMediaQuery } from '../../lib/hooks';
import type { Connection } from '../../lib/connection';
import type { ClientState } from '../../lib/store';
import { COLORS, type Card as CardT, type Color } from '../../lib/protocol';
import { affordability, bonuses, describeEvent, discardNeeded, gemSelectionHint, gemsToAction, mustPass, RESERVE_LIMIT, tokenTotal } from '../../game/hints';
import { ChatPanel } from '../chat/ChatPanel';
import { BoardCanvas } from './BoardCanvas';
import { DiscardModal, NobleChoiceModal, NobleInspectModal, ResultsModal, type ResultRow } from './dialogs';
import { BonusCounts, CostPips, GemCounts, MiniCard, NobleChip, PlayerBadge } from './parts';
import { useGameController } from './useGameController';
import { discountedCost } from '../../game/hints';

export interface GameScreenProps {
  conn: Connection;
  state: ClientState;
  onLeave: () => void;
  onResign: () => Promise<void>;
  roomName: string;
}

export function GameScreen({ conn, state, onLeave, onResign, roomName }: GameScreenProps) {
  const game = state.game!;
  const room = state.room!;
  const toast = useToast();
  const wide = useMediaQuery('(min-width: 1024px)');
  const [chatOpen, setChatOpen] = useState(false);
  const [handOpen, setHandOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [resignAsk, setResignAsk] = useState(false);
  const [resultsOpen, setResultsOpen] = useState(true);
  const ctl = useGameController(conn, game, toast.error);
  const view = game.view;
  const over = game.status !== 'playing';

  const nameOfUser = useCallback((uid: string | undefined) => room.members.find((m) => m.user_id === uid)?.display_name ?? 'Player', [room.members]);
  const nameOfSeat = useCallback((seat: number) => nameOfUser(game.seats[seat]), [nameOfUser, game.seats]);
  const meId = state.me?.id;

  // Animate only transitions that arrive live (not the first render / snapshots).
  const firstVersion = useRef(game.version);
  const animate = game.reason !== 'snapshot' && game.version !== firstVersion.current;

  const lastEvent = useMemo(() => {
    const lines = game.events.map((e) => describeEvent(e, nameOfSeat)).filter(Boolean) as string[];
    const note = game.reason === 'auto_skip' ? ' (auto-played)' : game.reason === 'forfeit' ? ' (forfeit)' : '';
    return lines.length ? lines.join(' · ') + note : null;
  }, [game.events, game.reason, nameOfSeat]);

  useEffect(() => {
    if (chatOpen) conn.store.dispatch({ kind: 'local/read' });
  }, [chatOpen, state.unread, conn]);

  // Results re-open for a new finished game
  useEffect(() => {
    if (over) setResultsOpen(true);
  }, [over, game.game_id]);

  const rows: ResultRow[] = view.players.map((p, seat) => ({
    seat,
    name: nameOfSeat(seat),
    prestige: p.prestige,
    cards: p.purchased.length,
    nobles: p.nobles.length,
    winner: (game.winners ?? []).includes(game.seats[seat] ?? ''),
    you: game.seats[seat] === meId,
  }));

  const turnName = game.turn_seat !== null ? nameOfSeat(game.turn_seat) : null;
  const sendChat = (body: string) => conn.sendChat(body).catch((e) => toast.error((e as Error).message));
  const retryChat = (p: { client_msg_id: string; body: string }) => {
    conn.store.dispatch({ kind: 'local/chat_dismiss', client_msg_id: p.client_msg_id });
    void sendChat(p.body);
  };

  const chat = (
    <ChatPanel
      className="h-full"
      messages={state.chat}
      pending={state.pendingChat}
      meId={meId}
      onSend={sendChat}
      onRetry={retryChat}
      onDismiss={(p) => conn.store.dispatch({ kind: 'local/chat_dismiss', client_msg_id: p.client_msg_id })}
    />
  );
  const hand = ctl.me ? <MyHand ctl={ctl} view={view} /> : <Text tone="muted">You are spectating.</Text>;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="game-screen">
      {/* header */}
      <header className="flex min-h-14 shrink-0 items-center gap-2 border-b-2 border-line bg-surface px-3 py-1.5">
        <IconButton icon="menu" label="Menu" variant="ghost" onClick={() => setMenuOpen(true)} data-testid="menu-button" />
        <Stack gap={0} className="min-w-0 flex-1">
          <Text size="2xs" tone="faint" truncate>
            {roomName}
          </Text>
          <TurnIndicator over={over} myTurn={ctl.myTurn} name={turnName} phase={ctl.phase} finalRound={view.final_round} />
        </Stack>
        {!wide ? <IconButton icon="chat" label="Chat" badge={state.unread > 0 ? Math.min(state.unread, 9) : undefined} onClick={() => setChatOpen(true)} data-testid="chat-toggle" /> : null}
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <OpponentStrip game={game} state={state} nameOfSeat={nameOfSeat} />
          <div className="relative min-h-[15rem] flex-1 bg-bg">
            <BoardCanvas game={game} affordable={ctl.affordable} selection={ctl.selection} onPick={ctl.pick} animate={animate} events={game.events} />
            <MarketList ctl={ctl} view={view} />
          </div>
          <ActionDock ctl={ctl} view={view} game={game} lastEvent={lastEvent} turnName={turnName} over={over} onOpenHand={() => setHandOpen(true)} compactHand={!wide} />
        </section>

        {wide ? (
          <aside className="flex w-[22rem] shrink-0 flex-col border-l-2 border-line bg-surface">
            <Tabs
              className="min-h-0 flex-1"
              panelClassName="min-h-0 overflow-y-auto"
              tabs={[
                { id: 'chat', label: 'Chat', badge: state.unread > 0 ? Math.min(state.unread, 9) : undefined, content: <div className="h-[calc(100dvh-8rem)]">{chat}</div> },
                { id: 'hand', label: 'Your hand', content: <div className="p-3">{hand}</div> },
              ]}
            />
          </aside>
        ) : null}
      </div>

      {/* mobile sheets */}
      {!wide ? (
        <>
          <Sheet open={chatOpen} onClose={() => setChatOpen(false)} title="Chat" height="tall" testId="chat-sheet">
            <div className="h-full">{chat}</div>
          </Sheet>
          <Sheet open={handOpen} onClose={() => setHandOpen(false)} title="Your hand" testId="hand-sheet">
            <div className="p-4">{hand}</div>
          </Sheet>
        </>
      ) : null}

      <Modal
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title="Table menu"
        testId="menu-modal"
        footer={
          <Stack gap={2}>
            {!over ? (
              <Button block variant="danger" onClick={() => (setMenuOpen(false), setResignAsk(true))} data-testid="resign-button">
                Resign game
              </Button>
            ) : null}
            <Button block variant="secondary" onClick={onLeave} data-testid="leave-to-lobby">
              {over ? 'Back to lobby' : 'Back to lobby (keep playing)'}
            </Button>
          </Stack>
        }
      >
        <Stack gap={3}>
          <Text size="sm" tone="muted">
            Room code: <b className="font-pixel text-text">{room.code}</b>
          </Text>
          <Text size="xs" tone="faint">
            Leaving this page does not forfeit — you can come back and resume. After a minute offline the table plays for you; after 10 minutes you forfeit.
          </Text>
        </Stack>
      </Modal>
      <Modal open={resignAsk} onClose={() => setResignAsk(false)} title="Resign?" footer={<Inline gap={2}><Button variant="ghost" onClick={() => setResignAsk(false)}>Cancel</Button><Button variant="danger" onClick={() => (setResignAsk(false), void onResign())} data-testid="confirm-resign">Resign</Button></Inline>}>
        <Text>You will forfeit this game. This cannot be undone.</Text>
      </Modal>

      <DiscardModal open={ctl.myTurn && ctl.phase === 'discard' && !!ctl.me} tokens={ctl.me?.tokens ?? { white: 0, blue: 0, green: 0, red: 0, black: 0, gold: 0 }} busy={ctl.busy} onConfirm={(tokens) => void ctl.send({ type: 'discard_tokens', tokens })} />
      <NobleChoiceModal open={ctl.myTurn && ctl.phase === 'choose_noble'} options={view.phase.type === 'choose_noble' ? view.phase.options : []} view={view} busy={ctl.busy} onChoose={(id) => void ctl.send({ type: 'choose_noble', noble: id })} />
      <NobleInspectModal noble={view.nobles.find((n) => n.id === ctl.inspectNoble)} onClose={() => ctl.setInspectNoble(null)} />
      <ResultsModal open={over && resultsOpen} rows={rows} abandoned={game.status === 'abandoned'} onClose={() => setResultsOpen(false)} onLobby={onLeave} />
    </div>
  );
}

function TurnIndicator({ over, myTurn, name, phase, finalRound }: { over: boolean; myTurn: boolean; name: string | null; phase: string; finalRound: boolean }) {
  if (over) return <Heading level={3} tone="warning" id="turn-indicator">Game over</Heading>;
  return (
    <Inline gap={2} wrap data-testid="turn-indicator" data-my-turn={myTurn}>
      <span className={cx('font-pixel text-xs leading-5', myTurn ? 'text-accent' : 'text-text')} aria-live="polite">
        {myTurn ? 'Your turn' : `${name ?? '…'}'s turn`}
      </span>
      {myTurn && phase === 'discard' ? <Badge tone="warning">discard</Badge> : null}
      {myTurn && phase === 'choose_noble' ? <Badge tone="warning">noble</Badge> : null}
      {finalRound ? <Badge tone="danger">final round</Badge> : null}
    </Inline>
  );
}

function OpponentStrip({ game, state, nameOfSeat }: { game: NonNullable<ClientState['game']>; state: ClientState; nameOfSeat: (s: number) => string }) {
  const view = game.view;
  return (
    <div className="shrink-0 border-b-2 border-line bg-surface/80" data-testid="players-strip">
      <ul className="m-0 flex list-none gap-2 overflow-x-auto p-2 max-sm:p-1.5">
        {view.players.map((p, seat) => {
          const uid = game.seats[seat] ?? '';
          const you = seat === game.you_seat;
          const turn = game.turn_seat === seat;
          const live = state.presence[uid];
          const member = state.room?.members.find((m) => m.user_id === uid);
          const presence = live ?? (member?.presence === 'forfeited' ? 'forfeited' : member?.presence === 'away' ? 'away' : undefined);
          const win = (game.winners ?? []).includes(uid);
          return (
            <li key={seat} data-testid={`player-${seat}`} data-turn={turn} className={cx('min-w-[10.5rem] flex-1 rounded-md border-2 bg-surface-2 p-2 max-sm:p-1.5', turn ? 'border-accent' : 'border-line')}>
              <Stack gap={1} className="max-sm:gap-0.5">
                <PlayerBadge name={nameOfSeat(seat)} presence={presence} you={you} turn={turn && game.status === 'playing'} />
                <Inline gap={3} justify="between">
                  <Inline gap={1} title="Prestige">
                    <Icon name="star" size={16} className="text-warning" />
                    <span className="font-pixel text-xs" data-testid={`prestige-${seat}`}>{p.prestige}</span>
                    {win ? <Badge tone="success">win</Badge> : null}
                  </Inline>
                  <Inline gap={1} title="Gems held">
                    <GemIcon gem="white" size={16} label={false} />
                    <span className="font-pixel text-2xs">{tokenTotal(p.tokens)}</span>
                  </Inline>
                  <Inline gap={1} title="Reserved cards">
                    <Icon name="hand" size={16} className="text-muted" />
                    <span className="font-pixel text-2xs">{p.reserved.length}</span>
                  </Inline>
                  <Inline gap={1} title="Nobles">
                    <Icon name="crown" size={16} className="text-warning" />
                    <span className="font-pixel text-2xs">{p.nobles.length}</span>
                  </Inline>
                </Inline>
                {!you ? <BonusCounts bonuses={bonuses(p)} /> : null}
              </Stack>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Screen-reader / keyboard / test access to everything on the 3D table. */
function MarketList({ ctl, view }: { ctl: ReturnType<typeof useGameController>; view: NonNullable<ClientState['game']>['view'] }) {
  const bonus = ctl.me ? bonuses(ctl.me) : null;
  // colours (comma separated) the viewer still lacks for this card, one entry per missing gem — exposed for tests / assistive tech
  const missing = (c: CardT) =>
    !ctl.me || !bonus
      ? ''
      : COLORS.flatMap((col, i) => Array<string>(Math.max(0, (c.cost[i] ?? 0) - bonus[col] - ctl.me!.tokens[col])).fill(col)).join(',');
  const cost = (c: CardT) => COLORS.map((col, i) => (c.cost[i] ? `${c.cost[i]} ${col}` : null)).filter(Boolean).join(', ');
  return (
    <ul className="sr-only" aria-label="Cards on the table">
      {view.board.flatMap((row, ti) =>
        row.map((c) => (
          <li key={c.id}>
            <button type="button" data-testid={`market-card-${c.id}`} data-affordable={ctl.affordable.has(c.id)} data-points={c.points} data-bonus={c.bonus} data-missing={missing(c)} onClick={() => ctl.pick({ kind: 'card', id: c.id, tier: (ti + 1) as 1 | 2 | 3 })}>
              Tier {c.tier} card, {c.bonus} bonus, {c.points} points, costs {cost(c)}
            </button>
          </li>
        )),
      )}
      {([1, 2, 3] as const).map((t) => (
        <li key={t}>
          <button type="button" data-testid={`market-deck-${t}`} onClick={() => ctl.pick({ kind: 'deck', tier: t })}>
            Tier {t} deck, {view.deck_counts[t - 1]} cards left
          </button>
        </li>
      ))}
    </ul>
  );
}

function MyHand({ ctl, view }: { ctl: ReturnType<typeof useGameController>; view: NonNullable<ClientState['game']>['view'] }) {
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

function ActionDock({ ctl, view, game, lastEvent, turnName, over, onOpenHand, compactHand }: { ctl: ReturnType<typeof useGameController>; view: NonNullable<ClientState['game']>['view']; game: NonNullable<ClientState['game']>; lastEvent: string | null; turnName: string | null; over: boolean; onOpenHand: () => void; compactHand: boolean }) {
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
    <div className="safe-bottom shrink-0 border-t-2 border-line bg-surface p-3 max-sm:p-2" data-testid="action-dock">
      <Stack gap={2} className="max-sm:gap-1.5">
        {lastEvent ? (
          <Text size="2xs" tone="faint" truncate data-testid="last-event">
            Last: {lastEvent}
          </Text>
        ) : null}
        <Text size="sm" tone={myTurn && !over ? 'accent' : 'muted'} aria-live="polite" data-testid="guidance" className="min-h-[2.25rem] leading-snug">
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
                  <CostPips cost={sel.card.cost} discount={discountedCost(sel.card, myBonus!)} />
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
            <button type="button" onClick={onOpenHand} className="flex min-h-11 items-center justify-between gap-2 rounded-md border-2 border-line bg-surface-2 px-3 py-1.5 text-left" data-testid="hand-summary" aria-label="Open your hand">
              <GemCounts tokens={me.tokens} size={16} />
              <Inline gap={2}>
                <Icon name="star" size={16} className="text-warning" />
                <span className="font-pixel text-xs">{me.prestige}</span>
                <Icon name="hand" size={16} className="text-muted" />
                <span className="font-pixel text-2xs">{me.reserved.length}</span>
              </Inline>
            </button>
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
    </div>
  );
}

function GemBar({ ctl, bank, picked }: { ctl: ReturnType<typeof useGameController>; bank: NonNullable<ClientState['game']>['view']['bank']; picked: Color[] }) {
  return (
    <Inline gap={2} justify="between" data-testid="gem-bar" role="group" aria-label="Gem bank">
      {COLORS.map((c) => {
        const n = picked.filter((x) => x === c).length;
        return (
          <button
            key={c}
            type="button"
            disabled={bank[c] <= 0}
            aria-pressed={n > 0}
            aria-label={`${gemLabel(c)} gem, ${bank[c]} in bank${n ? `, ${n} selected` : ''}`}
            data-testid={`gem-${c}`}
            onClick={() => ctl.toggleColor(c)}
            className={cx('relative flex min-h-12 min-w-11 flex-1 flex-col items-center justify-center rounded-md border-2 bg-surface-2 px-1 py-1 active:translate-y-0.5 disabled:opacity-40', n > 0 ? 'border-accent bg-surface-3' : 'border-line')}
          >
            <GemIcon gem={c} size={24} label={false} />
            <span className="font-pixel text-2xs tabular-nums">{bank[c]}</span>
            {n > 0 ? <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-accent px-1 text-center text-2xs font-bold leading-5 text-on-primary">{n}</span> : null}
          </button>
        );
      })}
      <div className="flex min-h-12 min-w-11 flex-1 flex-col items-center justify-center rounded-md border-2 border-line/60 px-1 py-1 opacity-70" title="Gold (joker) — gained by reserving" aria-label={`Gold, ${bank.gold} in bank`}>
        <GemIcon gem="gold" size={24} label={false} />
        <span className="font-pixel text-2xs tabular-nums">{bank.gold}</span>
      </div>
    </Inline>
  );
}
