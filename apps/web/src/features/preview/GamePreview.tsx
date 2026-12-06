import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, Icon, Inline, PlayerCard, Stack, Text, cx } from '../../design-system';
import { DEMO_NAMES, buildDemoFrames, demoGameState } from '../../game/demo';
import { bonuses } from '../../game/hints';
import { useMediaQuery } from '../../lib/hooks';
import { BOARD_BOUNDS, COMPACT_BOUNDS, boardAspect } from '../../three/layout';
import type { Selection } from '../game/useGameController';
import { BonusCounts, GemCounts } from '../game/parts';

// three.js is the heavy part: load it after the page (and its CTAs) are interactive.
const BoardCanvas = lazy(() => import('../game/BoardCanvas').then((m) => ({ default: m.BoardCanvas })));

const STEP_MS = 3200;
const NO_SELECTION: Selection = { kind: 'none' };
const NONE: ReadonlySet<number> = new Set();
const noop = () => {};

/** Loop state: which frame is showing, whether it advances by itself. Pure of the DOM so it can be tested. */
export function useDemoLoop(frameCount: number, { autoplay, visible }: { autoplay: boolean; visible: boolean }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(autoplay);
  const [animate, setAnimate] = useState(false);
  useEffect(() => setPlaying(autoplay), [autoplay]);
  const goto = useCallback(
    (i: number) => {
      const next = ((i % frameCount) + frameCount) % frameCount;
      // wrapping back to the fresh table is a reset, not a move: no flying pieces
      setAnimate(next !== 0);
      setIndex(next);
    },
    [frameCount],
  );
  useEffect(() => {
    if (!playing || !visible) return;
    const t = setTimeout(() => goto(index + 1), index === 0 ? STEP_MS * 0.75 : STEP_MS);
    return () => clearTimeout(t);
  }, [playing, visible, index, goto]);
  return { index, playing, animate, setPlaying, next: () => goto(index + 1) };
}

/** True while the element is on screen and the tab is in the foreground (don't burn battery off-screen). */
function useOnScreen(ref: React.RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(true);
  const [foreground, setForeground] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setSeen(!!e?.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  useEffect(() => {
    const on = () => setForeground(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return seen && foreground;
}

/**
 * Logged-out landing: the real 3D board playing a short scripted game. Entirely local —
 * no API, WebSocket or auth calls are made from here.
 */
export function GamePreview({ className }: { className?: string }) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const frames = useMemo(() => buildDemoFrames(), []);
  const root = useRef<HTMLDivElement>(null);
  const boardBox = useRef<HTMLDivElement>(null);
  const visible = useOnScreen(root);
  const { index, playing, animate, setPlaying, next } = useDemoLoop(frames.length, { autoplay: !reduced, visible });
  const frame = frames[index]!;
  const game = useMemo(() => demoGameState(frame), [frame]);
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);
  useEffect(() => {
    const el = boardBox.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < 640));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const aspect = boardAspect(narrow ? COMPACT_BOUNDS : BOARD_BOUNDS);

  return (
    <section ref={root} aria-label="Game preview" className={className} data-testid="game-preview" data-frame={index} data-playing={playing}>
      <Card padding={3} className="w-full">
        <Stack gap={3}>
          <Inline justify="between" gap={2}>
            <Badge tone="info">Preview</Badge>
            <Inline gap={2}>
              <Button size="sm" variant="ghost" onClick={() => setPlaying(!playing)} aria-pressed={playing} data-testid="preview-toggle" aria-label={playing ? 'Pause preview' : 'Play preview'}>
                {playing ? 'Pause' : 'Play'}
              </Button>
              <Button size="sm" variant="secondary" onClick={next} data-testid="preview-next" aria-label="Show next move">
                Next move
              </Button>
            </Inline>
          </Inline>

          <div ref={boardBox} className="relative w-full overflow-hidden rounded-md border-2 border-line bg-bg" style={{ aspectRatio: aspect }} data-testid="preview-board">
            <Suspense fallback={<div className="grid h-full place-items-center text-xs text-muted">Setting the table…</div>}>
              <BoardCanvas
                game={game}
                affordable={NONE}
                selection={NO_SELECTION}
                onPick={noop}
                animate={animate && !reduced}
                events={frame.events}
                label="Preview of a Casper table: two players take gems, buy and reserve cards"
                unavailable={<div className="grid h-full place-items-center p-4 text-center text-xs text-muted">The 3D preview needs WebGL. Create an account to play!</div>}
              />
            </Suspense>
          </div>

          <Text size="sm" tone="default" className="min-h-10" data-testid="preview-caption" aria-live={playing ? 'off' : 'polite'}>
            {frame.caption}
          </Text>

          <Inline gap={2} align="stretch" className="flex-nowrap">
            {frame.view.players.map((p, seat) => (
              <PlayerCard key={seat} active={frame.view.current === seat && index > 0} className="min-w-0">
                <Stack gap={1}>
                  <Inline gap={1} justify="between">
                    <Text size="xs" weight="bold" truncate>
                      {DEMO_NAMES[seat]}
                    </Text>
                    <Inline gap={1} title="Prestige">
                      <Icon name="star" size={16} className="text-warning" />
                      <span className="font-pixel text-2xs">{p.prestige}</span>
                    </Inline>
                  </Inline>
                  <BonusCounts bonuses={bonuses(p)} />
                  <GemCounts tokens={p.tokens} size={16} hideZero />
                </Stack>
              </PlayerCard>
            ))}
          </Inline>
          <div className={cx('flex items-center gap-2')} aria-label="Gem bank">
            <Text size="2xs" tone="faint">
              Bank
            </Text>
            <GemCounts tokens={frame.view.bank} size={16} />
          </div>
        </Stack>
      </Card>
    </section>
  );
}
