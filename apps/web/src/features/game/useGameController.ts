import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Connection } from '../../lib/connection';
import { describeError } from '../../lib/errors';
import { newId, type Action, type Card, type Color, type GameState, type Gem, type PublicPlayer } from '../../lib/protocol';
import { playLocalSound } from '../../audio';
import { affordability, bonuses, gemsToAction, toggleGem, type GemPick } from '../../game/hints';
import type { PickTarget } from '../../three/BoardScene';

export type Selection =
  | { kind: 'none' }
  | { kind: 'gems'; colors: GemPick }
  | { kind: 'card'; card: Card; from: 'board' | 'reserved' }
  | { kind: 'deck'; tier: 1 | 2 | 3 };

export interface GameController {
  me: PublicPlayer | null;
  myTurn: boolean;
  phase: GameState['view']['phase']['type'];
  selection: Selection;
  busy: boolean;
  affordable: ReadonlySet<number>;
  inspectNoble: number | null;
  setInspectNoble: (id: number | null) => void;
  clear: () => void;
  pick: (t: PickTarget) => void;
  toggleColor: (c: Color) => void;
  selectReserved: (card: Card) => void;
  send: (a: Action) => Promise<boolean>;
  confirmGems: () => Promise<boolean>;
}

/** All player-facing interaction state for the game screen (selection, sending, guidance). */
export function useGameController(conn: Connection, game: GameState, onError: (m: string) => void): GameController {
  const view = game.view;
  const [selection, setSelection] = useState<Selection>({ kind: 'none' });
  const [busy, setBusy] = useState(false);
  const [inspectNoble, setInspectNoble] = useState<number | null>(null);
  const mySeat = game.you_seat;
  const me = mySeat !== null ? (view.players[mySeat] ?? null) : null;
  const myTurn = mySeat !== null && game.turn_seat === mySeat && game.status === 'playing';
  const phase = view.phase.type;

  // A new game state (any player's move) resets pending selections.
  const lastVersion = useRef(game.version);
  useEffect(() => {
    if (lastVersion.current !== game.version) {
      lastVersion.current = game.version;
      setSelection({ kind: 'none' });
    }
  }, [game.version]);

  const affordable = useMemo(() => {
    const s = new Set<number>();
    if (!me || !myTurn || phase !== 'main') return s;
    const b = bonuses(me);
    for (const c of view.board.flat()) if (c && affordability(c, me.tokens, b).affordable) s.add(c.id);
    return s;
  }, [me, myTurn, phase, view.board]);

  const clear = useCallback(() => setSelection({ kind: 'none' }), []);

  const send = useCallback(
    async (action: Action) => {
      setBusy(true);
      try {
        await conn.sendAction(action, newId());
        setSelection({ kind: 'none' });
        return true;
      } catch (e) {
        playLocalSound('invalid');
        onError(describeError(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [conn, onError],
  );

  const toggleColor = useCallback(
    (c: Color) => {
      if (!myTurn || phase !== 'main') return;
      setSelection((s) => {
        const colors = s.kind === 'gems' ? s.colors : [];
        const next = toggleGem(colors, c, view.bank);
        return next.length === 0 ? { kind: 'none' } : { kind: 'gems', colors: next };
      });
    },
    [myTurn, phase, view.bank],
  );

  const pick = useCallback(
    (t: PickTarget) => {
      if (t.kind === 'noble') return setInspectNoble(t.id);
      if (!myTurn || phase !== 'main') {
        // not your turn: still allow inspecting a card
        if (t.kind === 'card') {
          const card = view.board[t.tier - 1]?.find((c) => c?.id === t.id);
          if (card) setSelection((s) => (s.kind === 'card' && s.card.id === card.id ? { kind: 'none' } : { kind: 'card', card, from: 'board' }));
        }
        return;
      }
      if (t.kind === 'gem') {
        if (t.gem !== 'gold') toggleColor(t.gem as Color);
        return;
      }
      if (t.kind === 'card') {
        const card = view.board[t.tier - 1]?.find((c) => c?.id === t.id);
        if (card) setSelection((s) => (s.kind === 'card' && s.card.id === card.id ? { kind: 'none' } : { kind: 'card', card, from: 'board' }));
        return;
      }
      if (t.kind === 'deck') setSelection((s) => (s.kind === 'deck' && s.tier === t.tier ? { kind: 'none' } : { kind: 'deck', tier: t.tier }));
    },
    [myTurn, phase, view.board, toggleColor],
  );

  const selectReserved = useCallback((card: Card) => {
    setSelection((s) => (s.kind === 'card' && s.card.id === card.id ? { kind: 'none' } : { kind: 'card', card, from: 'reserved' }));
  }, []);

  const confirmGems = useCallback(async () => {
    if (selection.kind !== 'gems') return false;
    const a = gemsToAction(selection.colors, view.bank);
    if (!a) return false;
    return send(a);
  }, [selection, view.bank, send]);

  return { me, myTurn, phase, selection, busy, affordable, inspectNoble, setInspectNoble, clear, pick, toggleColor, selectReserved, send, confirmGems };
}

export function selectedGems(sel: Selection): Gem[] {
  return sel.kind === 'gems' ? [...new Set(sel.colors)] : [];
}

export type GameCtl = ReturnType<typeof useGameController>;
