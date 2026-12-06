import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, Grid, Icon, Inline, PlayerCard, Spinner, Stack, Text } from '../../design-system';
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

/**
 * `visible`: on screen and the tab is in the foreground (don't burn battery off-screen).
 * `near`: has been within `margin` of the viewport at least once (sticky) — the cue to start loading.
 */
function useOnScreen(ref: React.RefObject<HTMLElement | null>, margin = '200px'): { visible: boolean; near: boolean } {
  const noIo = typeof IntersectionObserver === 'undefined';
  const [seen, setSeen] = useState(true);
  const [near, setNear] = useState(noIo);
  const [foreground, setForeground] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const live = new IntersectionObserver(([e]) => setSeen(!!e?.isIntersecting));
    const early = new IntersectionObserver(([e]) => e?.isIntersecting && setNear(true), { rootMargin: margin });
    live.observe(el);
    early.observe(el);
    return () => (live.disconnect(), early.disconnect());
  }, [ref, margin]);
  useEffect(() => {
    const on = () => setForeground(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return { visible: seen && foreground, near };
}

/** Wait for an idle moment (or a short timeout where `requestIdleCallback` does not exist). */
function useIdle(armed: boolean): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!armed || idle) return;
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    if (w.requestIdleCallback) {
      const h = w.requestIdleCallback(() => setIdle(true), { timeout: 1500 });
      return () => w.cancelIdleCallback?.(h);
    }
    const t = setTimeout(() => setIdle(true), 50);
    return () => clearTimeout(t);
  }, [armed, idle]);
  return idle;
}

/** Data-saver or a very small device: don't pull three.js and a WebGL context unasked. */
function lightweightDevice(): boolean {
  const n = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
  return !!n.connection?.saveData || (n.deviceMemory !== undefined && n.deviceMemory <= 2);
}

function Placeholder({ children }: { children: React.ReactNode }) {
  return <div className="grid h-full place-items-center p-4 text-center">{children}</div>;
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
  const { visible, near } = useOnScreen(root);
  const idle = useIdle(near);
  const coarse = useMediaQuery('(pointer: coarse)');
  const [lite] = useState(lightweightDevice);
  const [forced, setForced] = useState(false);
  const show3d = idle && (!lite || forced);
  const btnSize = coarse ? 'md' : 'sm';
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
    <section ref={root} aria-label="Sneak peek of a game" className={className} data-testid="game-preview" data-frame={index} data-playing={playing}>
      <Card padding={3} className="w-full">
        <Stack gap={3}>
          <Inline justify="between" gap={2}>
            <Badge tone="info">Sneak peek</Badge>
            <Inline gap={2}>
              <Button size={btnSize} variant="ghost" onClick={() => setPlaying(!playing)} data-testid="preview-toggle" aria-label={playing ? 'Pause the sneak peek' : 'Play the sneak peek'}>
                {playing ? 'Pause' : 'Play'}
              </Button>
              <Button size={btnSize} variant="secondary" onClick={next} data-testid="preview-next" aria-label="See the next move">
                Next move
              </Button>
            </Inline>
          </Inline>

          <div ref={boardBox} className="relative w-full overflow-hidden rounded-md border-2 border-line bg-bg" style={{ aspectRatio: aspect }} data-testid="preview-board">
            {show3d ? (
              <Suspense fallback={<Placeholder>{<Spinner size={16} label="Setting the table…" />}</Placeholder>}>
                <BoardCanvas
                  game={game}
                  affordable={NONE}
                  selection={NO_SELECTION}
                  onPick={noop}
                  animate={animate && !reduced}
                  events={frame.events}
                  label="A Casper table where two players take gems, buy cards and save cards for later"
                  unavailable={
                    <Placeholder>
                      <Text size="xs" tone="muted">
                        Can't show the sneak peek on this device — but you can still play! Create an account to join in.
                      </Text>
                    </Placeholder>
                  }
                />
              </Suspense>
            ) : lite && idle ? (
              <Placeholder>
                <Stack gap={2} align="center">
                  <Text size="xs" tone="muted">
                    Sneak peek paused to save your data.
                  </Text>
                  <Button size="sm" variant="secondary" onClick={() => setForced(true)} data-testid="preview-load">
                    Show the sneak peek
                  </Button>
                </Stack>
              </Placeholder>
            ) : (
              <Placeholder>
                <Spinner size={16} label="Setting the table…" />
              </Placeholder>
            )}
          </div>

          <Text size="sm" tone="default" className="min-h-10" data-testid="preview-caption" aria-live={playing ? 'off' : 'polite'}>
            {frame.caption}
          </Text>

          <Grid cols={2} gap={2}>
            {frame.view.players.map((p, seat) => (
              <PlayerCard key={seat} compact active={frame.actor === seat}>
                <Stack gap={1}>
                  <Inline gap={1} justify="between">
                    <Text size="xs" weight="bold" truncate>
                      {DEMO_NAMES[seat]}
                    </Text>
                    <Inline gap={1} title="Points">
                      <Icon name="star" size={16} className="text-warning" />
                      <span className="font-pixel text-2xs">{p.prestige}</span>
                    </Inline>
                  </Inline>
                  <BonusCounts bonuses={bonuses(p)} />
                  <GemCounts tokens={p.tokens} size={16} hideZero />
                </Stack>
              </PlayerCard>
            ))}
          </Grid>
          <Inline gap={2} role="group" aria-label="Gems left in the pile">
            <Text size="2xs" tone="faint">
              Gem pile
            </Text>
            <GemCounts tokens={frame.view.bank} size={16} />
          </Inline>
        </Stack>
      </Card>
    </section>
  );
}
