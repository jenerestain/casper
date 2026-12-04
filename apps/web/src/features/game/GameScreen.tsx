import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Box, Button, Heading, IconButton, Inline, Modal, Sheet, Stack, Tabs, Text, cx, useToast } from '../../design-system';
import { useMediaQuery } from '../../lib/hooks';
import type { Connection } from '../../lib/connection';
import type { ClientState } from '../../lib/store';
import { describeEvent } from '../../game/hints';
import { ChatPanel } from '../chat/ChatPanel';
import { memberAvatar } from '../../lib/avatar';
import { ActionDock } from './ActionDock';
import { BoardCanvas } from './BoardCanvas';
import { DiscardModal, NobleChoiceModal, NobleInspectModal, ResultsModal, type ResultRow } from './dialogs';
import { MarketList } from './MarketList';
import { MyHand } from './MyHand';
import { OpponentStrip } from './OpponentStrip';
import { useGameController } from './useGameController';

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
    const note = game.reason === 'auto_skip' ? ' (away — turn skipped)' : game.reason === 'timeout_skip' ? ' (turn timed out)' : game.reason === 'forfeit' ? ' (forfeit)' : '';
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
      avatarOf={(uid) => memberAvatar(state.room?.members, uid)}
      onSend={sendChat}
      onRetry={retryChat}
      onDismiss={(p) => conn.store.dispatch({ kind: 'local/chat_dismiss', client_msg_id: p.client_msg_id })}
    />
  );
  const hand = ctl.me ? <MyHand ctl={ctl} view={view} /> : <Text tone="muted">You are spectating.</Text>;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="game-screen">
      {/* header */}
      <Inline as="header" gap={2} px={3} py={1} className="min-h-14 shrink-0 border-b-2 border-line bg-surface">
        <IconButton icon="menu" label="Menu" variant="ghost" onClick={() => setMenuOpen(true)} data-testid="menu-button" />
        <Stack gap={0} className="min-w-0 flex-1">
          <Text size="2xs" tone="faint" truncate>
            {roomName}
          </Text>
          <TurnIndicator over={over} myTurn={ctl.myTurn} name={turnName} phase={ctl.phase} finalRound={view.final_round} />
        </Stack>
        {!wide ? <IconButton icon="chat" label="Chat" badge={state.unread > 0 ? Math.min(state.unread, 9) : undefined} onClick={() => setChatOpen(true)} data-testid="chat-toggle" /> : null}
      </Inline>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <OpponentStrip game={game} state={state} nameOfSeat={nameOfSeat} />
          <div className="relative min-h-60 flex-1 bg-bg">
            <BoardCanvas game={game} affordable={ctl.affordable} selection={ctl.selection} onPick={ctl.pick} animate={animate} events={game.events} />
            <MarketList ctl={ctl} view={view} />
          </div>
          <ActionDock ctl={ctl} view={view} game={game} lastEvent={lastEvent} turnName={turnName} over={over} onOpenHand={() => setHandOpen(true)} compactHand={!wide} />
        </section>

        {wide ? (
          <aside className="flex w-88 shrink-0 flex-col border-l-2 border-line bg-surface">
            <Tabs
              className="min-h-0 flex-1"
              panelClassName="min-h-0 overflow-y-auto"
              tabs={[
                { id: 'chat', label: 'Chat', badge: state.unread > 0 ? Math.min(state.unread, 9) : undefined, content: <div className="h-[calc(100dvh-8rem)]">{chat}</div> },
                { id: 'hand', label: 'Your hand', content: <Box p={3}>{hand}</Box> },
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
            <Box p={4}>{hand}</Box>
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

