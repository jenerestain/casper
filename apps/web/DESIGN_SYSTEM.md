# Casper design system

Pixel-art ("8-bit") UI built from **tokens → primitives → feature components**. Live showcase: `/design-system`
(`src/pages/design-system.astro`, `src/features/DesignSystemPage.tsx`).

## Rules

1. **Tokens are defined once**, in `src/styles/global.css` (`@theme static { … }` + `:root` z-index vars). Tailwind generates its
   utilities from them (`bg-surface`, `text-muted`, `gap-3`, `rounded-md`, `shadow-pixel`, `z-modal`, …), the Three.js scene reads the same
   CSS variables at runtime (`readPalette()` in `src/three/pixel.ts`), and the showcase page renders them. Never hard-code a hex colour, a
   pixel spacing or a z-index in feature code.
2. **Feature components compose primitives** (`src/design-system/*`). Layout spacing comes from `Stack` / `Inline` / `Grid` / `Box`
   props (`gap`, `p`, `px`, `py` on the 4 px scale), not from ad-hoc `mt-*`/`space-y-*` utilities. A few className escapes remain for
   responsive tweaks (`max-sm:p-1.5`, `min-w-0`, `flex-1`) — they must not introduce new colours or spacing steps.
3. **Touch targets ≥ 44 px**: `Button` md/lg, `IconButton`, `Input`, `Tabs`, gem buttons all use `min-h-11`/`size-11` (token `--size-touch`).
   `Button size="sm"` (36 px) exists for dense desktop toolbars only and is not used on the game screen.
4. **Pixel look**: hard offset shadows (no blur), 2 px borders, tight radii, stepped animations (`steps()`), crisp SVG pixel icons
   (`shape-rendering: crispEdges`), `Press Start 2P` display font (SIL OFL 1.1, self-hosted via `@fontsource/press-start-2p`; body text is the system
   sans for legibility). `prefers-reduced-motion` disables animation.

## Tokens (`src/styles/global.css`)

| Group | Variables |
|---|---|
| Breakpoints | `--breakpoint-sm/md/lg/xl` (640 / 768 / 1024 / 1280). Mobile-first: unprefixed = phone, `lg:` = desktop sidebar layout |
| Spacing | `--spacing: 0.25rem` (4 px). Primitives expose `0 1 2 3 4 5 6 8 10 12 16` (`Space` type in `cx.ts`) |
| Colour – surfaces/text | `--color-bg`, `surface`, `surface-2`, `surface-3`, `line`, `text`, `muted`, `faint` |
| Colour – brand/status | `primary`, `primary-strong`, `on-primary`, `accent`, `success`, `warning`, `danger`, `info` |
| Colour – game | `gem-white/blue/green/red/black/gold`, `table`, `table-dark`, `wood` |
| Radii | `--radius-none/sm/md/lg/full` |
| Typography | `--font-display` (pixel), `--font-sans`, `--font-mono`; sizes `--text-2xs … --text-3xl` with line heights |
| Shadows | `--shadow-pixel-sm/pixel/pixel-lg/inset/focus` |
| Z-index | `--z-base 0, raised 10, sticky 20, banner 40, sheet 50, modal 60, toast 70` → utilities `z-banner`, `z-sheet`, … |
| Motion / size | `--ease-snap`, `--size-touch (44px)`, `--size-touch-lg` |

## Primitives (`src/design-system`, re-exported from `index.ts`)

| Area | Components |
|---|---|
| Layout | `Box`, `Stack`, `Inline`, `Grid`, `Container`, `Divider`, `Spacer`, `VisuallyHidden` |
| Typography | `Text` (size/tone/weight/pixel/truncate), `Heading` (level 1–4, pixel font) |
| Controls | `Button` (primary/accent/secondary/ghost/danger; md/lg/sm; `loading`, `icon`, `block`), `IconButton` (+ badge), `ToggleTile` (pressable tile with selected state + count badge; `StaticTile` for the inert variant), `Input`, `Select`, `Checkbox` (labelled, whole row is a 44 px target, optional hint), `Field` (label + hint/error wiring), `Slider` (native range, pixel thumb, 44 px hit area), `Tabs` (roving tabindex) |
| Surfaces | `Card`, `Panel` (title bar + actions), `EmptyState`, `PlayerCard` (player strip panel), `HelpSection` (labelled reading block), `ExampleBox` (framed mini illustration + caption) |
| Feedback | `Badge`, `Avatar` (+ presence dot), `Spinner`, `Progress`, `ConnectionBanner`, `ToastProvider`/`useToast` |
| Overlays | `Modal` (centered / bottom on phones, `size="lg"` for long reading content, focus trap, Esc, scroll lock, `dismissible={false}` for mandatory steps), `Sheet` (bottom or right drawer) |
| Icons | `Icon` (21 hand-drawn 8×8 pixel icons), `GemIcon` (6 token colours from tokens) |

Game-specific compositions (still built from primitives): `src/features/game/parts.tsx` (`GemCounts`, `BonusCounts`, `CostPips`, `MiniCard`,
`NobleChip`, `PlayerBadge`), split screen parts `OpponentStrip`, `ActionDock`, `MyHand`, `GemBar`, `MarketList`, `ChatPanel`, `ConnectionStatusBanner`.

## Error states

One presentation for every failure: `ErrorState` (`design-system/error.tsx`) = pixel ghost (`PixelGhost`, SVG rects, 5 moods) + status code + friendly title + short explanation + primary/secondary action + optional collapsed **Details** (technical text, reference id). It is a section with one heading (`level 1` on pages, `2` when inline), moves focus to the heading on page-level errors, shows a countdown when `autoRetry` is set (announced once to screen readers, the per-second text is `aria-hidden`, with a "Stop retrying" button), and respects `prefers-reduced-motion`.

- **Copy and actions** live in one place: `src/lib/errorCatalog.ts` (`401 403 404 429 500 502 503 504 offline maintenance` + in-app `room_not_found game_not_found not_a_member room_full unknown`). Add copy there, never inline in a feature.
- **Mapping**: `lib/errorMap.ts` — `viewForError(e)` (API/thrown errors → screen) and `kratosErrorView(body, id)` (Kratos error ids such as `security_csrf_violation`, `self_service_flow_expired`, `session_expired`, `browser_location_change_required` → friendly message + the right action).
- **Where it shows**: static pages `/404` and `/error/<code>` (Astro `ErrorLayout`, `features/errors/ErrorScreen.tsx`), Kratos `/auth/error`, `ErrorBoundary` around every island (`withErrorBoundary`), and in-app fatal states (room not found / not a member / lobby boot failure) via `<ErrorView compact />`. Transient connection trouble stays in `ConnectionBanner`.
- **Edge pages** (served by the public nginx even when web/api/kratos are down): `infra/nginx/errors/*.html`, generated from the catalog and ghost art by `node infra/nginx/errors/build.mjs` (re-run after editing the catalog; a vitest fails when they are stale). `error.css` there mirrors the colour tokens (a test compares them with `global.css`). See `docs/errors.md` for the nginx behaviour.
- The showcase is in `/design-system` → "Error states".

Help and marketing compositions: `src/features/help/HowToPlay.tsx` (`HowToPlayButton` — a button or, with `variant="icon"`, a header icon button — plus `HowToPlayDialog` / `HowToPlayContent`;
text mirrors `docs/rules.md`, examples are built from `MiniCard`, `CostPips`, `NobleChip`, `GemIcon`) and `src/features/preview/GamePreview.tsx` (the logged-out landing preview).

### Landing preview

`GamePreview` drives the *real* `BoardCanvas`/`BoardScene` with a recorded two-player game (take 3, take 2, buy, reserve from the deck, buy with gold, reserve face-up). The frames in `src/game/demo-data/frames.json` are *real engine output* (public view + redacted events);
`crates/rules/tests/demo_script.rs` replays `script.json` through `apply` and fails on drift (`UPDATE_DEMO_FRAMES=1 cargo test -p casper-rules --test demo_script` regenerates). Only the captions live in `src/game/demo.ts`. It loops every ~3 s.
looping every ~3 s. It is entirely local: no API, WebSocket or auth calls; three.js and the WebGL context are loaded only once the preview is within 200 px of the viewport and the browser is idle (never on data-saver / ≤ 2 GB devices unless asked), so the CTAs are interactive first. It pauses while off-screen / in a background tab,
has Pause/Play and *Next move* buttons, and with `prefers-reduced-motion` it starts paused and never animates (stepping is manual). It is shown only to logged-out visitors, and degrades
to a short text when WebGL is unavailable. The recording is unit-tested (token conservation, limits, event shapes, full board). Both components appear on `/design-system` (Game components).

## Adding a component

1. Need a new colour/space/radius? Add a token in `global.css` first, show it in `DesignSystemPage`.
2. Build it from primitives; use static class maps (Tailwind scans source — no string-built class names).
3. Provide accessible names/roles and ≥ 44 px targets; add a test in `src/design-system/design-system.test.tsx`.
4. Add it to the showcase page.

## Three.js assets (same visual language)

`src/three/` — low-poly geometry (8-sided token cylinders, thin card boxes), **procedural canvas textures** at tiny resolution
(cards 64×88 with 4×-scale cost digits in outlined chips, nobles 64×64, tokens 24×24, felt 64×64), `NearestFilter`, no mipmaps, `MeshBasicMaterial` for faces (flat/unlit), flat-shaded
Lambert for tokens and wood. Positions are snapped to a 1/8-unit grid (`snap()`), animations advance in discrete steps at 12 fps
(`stepped()`), tokens use one `InstancedMesh` per colour, rendering is on-demand (no idle frames) and pixel ratio is capped at 2.

Phone legibility: on portrait phones the board camera is straight top-down and fitted edge to edge, the 3D token row is hidden (the DOM gem bar is the control) and the
opponent strip collapses to one line per player (tap for their gems / discounts / reserved cards), so a card is ≈ 60 css px wide at 375 px. Cost chips are plates in the gem
colour with a dark edge **and** a light ring (white and black costs both stand out), a 12×20-texel digit with a 1-texel outline, and a small gem glyph (colour-blind aid); at most
two chips per row, two rows. Landscape phones (short viewports) get a scrolling board column + a scrolling controls column instead of squeezing everything into 375 px of height.
Keyboard focus on the visually hidden market list is mirrored on the table (white frame + lift on the focused card/deck + a caption).

## Sound (`src/audio`)

Original chiptune effects described as data (`sounds.ts`: square / triangle / noise notes), rendered with WebAudio (`engine.ts`; the `AudioContext` is created on the first user
gesture). `manager.ts` maps **server messages** to sounds (`game.state` events, `chat.message`, `presence`, `room.updated`); `room.snapshot`, `reason: "snapshot"` states and
versions already seen never play, so a reconnect does not replay anything. Nothing plays while the tab is hidden or muted. Mute + volume live in the table menu and persist in
`localStorage["casper:sound"]`. See `docs/audio.md`.
