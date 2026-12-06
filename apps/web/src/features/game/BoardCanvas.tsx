import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GameState } from '../../lib/protocol';
import { BoardScene, type PickTarget } from '../../three/BoardScene';
import { Button, Stack, Text } from '../../design-system';
import { selectedGems, type Selection } from './useGameController';

export interface BoardCanvasProps {
  game: GameState;
  affordable: ReadonlySet<number>;
  selection: Selection;
  onPick: (t: PickTarget) => void;
  animate: boolean;
  events: GameState['events'];
  /** card / deck the keyboard focus is on (from the accessible market list) */
  focus?: PickTarget | null;
  /** accessible name of the canvas */
  label?: string;
  /** shown instead of the retry card when WebGL is unavailable (the landing preview degrades silently) */
  unavailable?: ReactNode;
}

export function BoardCanvas({ game, affordable, selection, onPick, animate, events, focus = null, label = 'Game table', unavailable }: BoardCanvasProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<BoardScene | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const latest = useRef({ game, affordable, selection, animate, events, focus });
  latest.current = { game, affordable, selection, animate, events, focus };

  const sceneSel = useMemo(
    () => ({ cardId: selection.kind === 'card' ? selection.card.id : null, deckTier: selection.kind === 'deck' ? selection.tier : null, gems: selectedGems(selection) }),
    [selection],
  );

  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    if (!el || !box) return;
    let s: BoardScene;
    try {
      s = new BoardScene(el);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'WebGL unavailable');
      return;
    }
    scene.current = s;
    (window as unknown as { __casperBoard?: BoardScene }).__casperBoard = s;
    s.onPick = (t) => pickRef.current(t);
    const resize = () => s.setSize(box.clientWidth, box.clientHeight, window.devicePixelRatio || 1);
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    // Context loss (GPU reset, tab discarded, too many contexts): keep the browser's restore path open
    // (preventDefault), then rebuild the scene on a *fresh* canvas (`key={epoch}`) once the context is
    // back — or after a short wait if it never says so. Never leave the board on the failure card.
    let rebuild: ReturnType<typeof setTimeout> | undefined;
    const rebuildNow = () => {
      clearTimeout(rebuild);
      setFailed(null);
      setEpoch((n) => n + 1);
    };
    const lost = (e: Event) => {
      e.preventDefault();
      clearTimeout(rebuild);
      rebuild = setTimeout(rebuildNow, 2500);
    };
    el.addEventListener('webglcontextlost', lost);
    el.addEventListener('webglcontextrestored', rebuildNow);
    const l = latest.current;
    s.setInput({ view: l.game.view, version: l.game.version, mySeat: l.game.you_seat, selection: sceneSel, affordable: l.affordable, takeable: new Set(), focus: l.focus, events: [], animate: false });
    return () => {
      ro.disconnect();
      clearTimeout(rebuild);
      el.removeEventListener('webglcontextlost', lost);
      el.removeEventListener('webglcontextrestored', rebuildNow);
      s.dispose();
      scene.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);

  useEffect(() => {
    scene.current?.setInput({ view: game.view, version: game.version, mySeat: game.you_seat, selection: sceneSel, affordable, takeable: new Set(), focus, events, animate });
  }, [game.view, game.version, game.you_seat, sceneSel, affordable, events, animate, focus]);

  if (failed && unavailable !== undefined) return <>{unavailable}</>;
  if (failed)
    return (
      <Stack align="center" justify="center" gap={3} p={6} className="h-full text-center">
        <Text tone="warning">The 3D table could not start ({failed}). You can still play with the controls below.</Text>
        <Button variant="secondary" onClick={() => (setFailed(null), setEpoch((n) => n + 1))}>
          Retry
        </Button>
      </Stack>
    );

  return (
    <div ref={wrap} className="relative h-full w-full overflow-hidden" data-testid="board-wrap" data-focus={focus ? (focus.kind === 'card' ? `card-${focus.id}` : focus.kind === 'deck' ? `deck-${focus.tier}` : focus.kind) : undefined}>
      <canvas key={epoch} ref={canvas} data-testid="board-canvas" role="img" aria-label={label} className="pixelated block h-full w-full touch-manipulation" />
    </div>
  );
}
