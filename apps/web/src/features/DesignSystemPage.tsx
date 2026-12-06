import { ErrorView } from './errors/ErrorScreen';
import { ERROR_CATALOG } from '../lib/errorCatalog';
import { useState } from 'react';
import {
  Avatar, Badge, Box, Button, Card, ConnectionBanner, Container, Divider, ExampleBox, Field, GemIcon, Grid, Heading, ICON_NAMES, Icon, IconButton, Inline, Input, Modal, Panel, Progress, Select, Sheet, Spinner, Stack, Tabs, Text, ToastProvider, ToggleTile, PlayerCard, useToast,
} from '../design-system';
import { CostPips, GemCounts, MiniCard } from './game/parts';
import { Logo } from './Logo';
import { HowToPlayButton, HowToPlayContent } from './help/HowToPlay';
import { GamePreview } from './preview/GamePreview';
import { emptyTokens, type Card as CardT } from '../lib/protocol';

const COLORS = ['bg', 'surface', 'surface-2', 'surface-3', 'line', 'text', 'muted', 'faint', 'primary', 'primary-strong', 'accent', 'success', 'warning', 'danger', 'info', 'gem-white', 'gem-blue', 'gem-green', 'gem-red', 'gem-black', 'gem-gold', 'table', 'wood'];
const SPACING = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16];
const RADII = ['sm', 'md', 'lg', 'full'];
const SHADOWS = ['pixel-sm', 'pixel', 'pixel-lg'];
const Z = ['base', 'raised', 'sticky', 'banner', 'sheet', 'modal', 'toast'];
const BREAKPOINTS = ['sm', 'md', 'lg', 'xl'];
const TYPE = ['2xs', 'xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl'];

const sampleCard: CardT = { id: 1, tier: 2, bonus: 'blue', points: 2, cost: [0, 0, 3, 5, 0] };

export default function DesignSystemPage() {
  return (
    <ToastProvider>
      <Page />
    </ToastProvider>
  );
}

function Section({ title, id, children }: { title: string; id: string; children: React.ReactNode }) {
  return (
    <Stack as="section" gap={4} id={id} aria-labelledby={`${id}-h`}>
      <Heading level={2} id={`${id}-h`} tone="primary">{title}</Heading>
      {children}
    </Stack>
  );
}

function Page() {
  const toast = useToast();
  const [modal, setModal] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [val, setVal] = useState('');
  return (
    <main className="py-8" data-testid="design-system">
      <Container size="lg">
        <Stack gap={10}>
          <Stack gap={3}>
            <a href="/"><Logo /></a>
            <Heading level={1}>Design system</Heading>
            <Text tone="muted">Tokens are defined once in <code className="font-mono text-accent">src/styles/global.css</code>; primitives live in <code className="font-mono text-accent">src/design-system</code>. See DESIGN_SYSTEM.md.</Text>
            <Inline gap={3} wrap>
              {['colors', 'spacing', 'type', 'radii', 'components', 'game'].map((s) => (
                <a key={s} href={`#${s}`} className="text-sm text-accent underline">{s}</a>
              ))}
            </Inline>
          </Stack>

          <Section title="Colour tokens" id="colors">
            <Grid cols={2} mdCols={4} gap={3}>
              {COLORS.map((c) => (
                <Stack key={c} gap={1}>
                  <div className="h-12 rounded-md border-2 border-line" style={{ background: `var(--color-${c})` }} />
                  <Text size="2xs" className="font-mono">--color-{c}</Text>
                </Stack>
              ))}
            </Grid>
          </Section>

          <Section title="Spacing scale (4px unit)" id="spacing">
            <Stack gap={2}>
              {SPACING.map((s) => (
                <Inline key={s} gap={3}>
                  <Text size="2xs" className="w-16 font-mono">space-{s}</Text>
                  <div className="h-3 bg-primary" style={{ width: `calc(var(--spacing) * ${s})`, minWidth: s ? undefined : 2 }} />
                  <Text size="2xs" tone="faint">{s * 4}px</Text>
                </Inline>
              ))}
            </Stack>
          </Section>

          <Section title="Typography" id="type">
            <Stack gap={2}>
              <Heading level={1}>Heading 1 — pixel display</Heading>
              <Heading level={2}>Heading 2 — Press Start 2P</Heading>
              <Heading level={3}>Heading 3</Heading>
              <Heading level={4}>Heading 4</Heading>
              <Divider />
              {TYPE.map((t) => (
                <p key={t} className="m-0 font-sans" style={{ fontSize: `var(--text-${t})` }}>text-{t}: The quick brown ghost jumps over the lazy gem.</p>
              ))}
            </Stack>
          </Section>

          <Section title="Radii, shadows, z-index, breakpoints" id="radii">
            <Inline gap={4} wrap>
              {RADII.map((r) => (
                <Stack key={r} gap={1} align="center">
                  <div className="size-14 border-2 border-line bg-surface-2" style={{ borderRadius: `var(--radius-${r})` }} />
                  <Text size="2xs" className="font-mono">radius-{r}</Text>
                </Stack>
              ))}
              {SHADOWS.map((s) => (
                <Stack key={s} gap={1} align="center">
                  <div className="size-14 rounded-md bg-surface-2" style={{ boxShadow: `var(--shadow-${s})` }} />
                  <Text size="2xs" className="font-mono">shadow-{s}</Text>
                </Stack>
              ))}
            </Inline>
            <Inline gap={2} wrap>{Z.map((z) => <Badge key={z}>z-{z}</Badge>)}</Inline>
            <Inline gap={2} wrap>{BREAKPOINTS.map((b) => <Badge key={b} tone="info">{b}: var(--breakpoint-{b})</Badge>)}</Inline>
          </Section>

          <Section title="Primitives" id="components">
            <Panel title="Buttons">
              <Inline gap={3} wrap>
                <Button>Primary</Button>
                <Button variant="accent">Accent</Button>
                <Button variant="secondary">Secondary</Button>
                <Button variant="danger">Danger</Button>
                <Button variant="ghost">Ghost</Button>
                <Button loading>Loading</Button>
                <Button disabled>Disabled</Button>
                <Button icon="plus" size="lg">Large</Button>
              </Inline>
              <Inline gap={3} wrap>
                {(['chat', 'menu', 'close', 'logout'] as const).map((i) => <IconButton key={i} icon={i} label={i} />)}
                <IconButton icon="chat" label="With badge" badge={3} />
              </Inline>
            </Panel>
            <Panel title="Forms">
              <Grid cols={1} mdCols={2} gap={4}>
                <Field label="Text input" hint="Hint text sits under the control">{({ id }) => <Input id={id} value={val} onChange={(e) => setVal(e.target.value)} placeholder="Type…" />}</Field>
                <Field label="With error" error="Something is wrong">{({ id, invalid }) => <Input id={id} invalid={invalid} defaultValue="bad value" />}</Field>
                <Field label="Select">{({ id }) => <Select id={id}><option>2 players</option><option>3 players</option></Select>}</Field>
              </Grid>
            </Panel>
            <Panel title="Feedback">
              <Inline gap={3} wrap>
                <Badge>neutral</Badge><Badge tone="primary">primary</Badge><Badge tone="success">success</Badge><Badge tone="warning">warning</Badge><Badge tone="danger">danger</Badge><Badge tone="info" dot>info</Badge>
              </Inline>
              <Inline gap={3} wrap>
                <Avatar name="Ada" presence="online" /><Avatar name="Bob" presence="away" /><Avatar name="Cy" presence="offline" size="lg" /><Spinner /><Box className="w-40"><Progress value={60} label="Progress" /></Box>
              </Inline>
              <Inline gap={3} wrap>
                <Button variant="secondary" onClick={() => toast.show('Heads up!', 'info')}>Info toast</Button>
                <Button variant="secondary" onClick={() => toast.success('Saved')}>Success toast</Button>
                <Button variant="secondary" onClick={() => toast.error('You cannot afford that card.')}>Error toast</Button>
              </Inline>
            </Panel>
            <Panel title="Connection banner">
              <Stack gap={2}>
                <ConnectionBanner state="connecting" />
                <ConnectionBanner state="reconnecting" attempt={3} retryInSec={4} onRetry={() => undefined} />
                <ConnectionBanner state="offline" onRetry={() => undefined} />
                <ConnectionBanner state="fatal" onLogin={() => undefined} />
                <ConnectionBanner state="connected" justRecovered />
              </Stack>
            </Panel>
            <Panel title="Overlays & tabs">
              <Inline gap={3} wrap>
                <Button variant="secondary" onClick={() => setModal(true)}>Open modal</Button>
                <Button variant="secondary" onClick={() => setSheet(true)}>Open sheet</Button>
              </Inline>
              <Tabs tabs={[{ id: 'a', label: 'Chat', badge: 2, content: <Text className="p-3">Chat tab</Text> }, { id: 'b', label: 'Hand', content: <Text className="p-3">Hand tab</Text> }]} />
            </Panel>
            <Panel title="Pixel icons (8×8)">
              <Inline gap={4} wrap>
                {ICON_NAMES.map((n) => (
                  <Stack key={n} gap={1} align="center"><Icon name={n} size={24} /><Text size="2xs" tone="faint">{n}</Text></Stack>
                ))}
              </Inline>
            </Panel>
          </Section>

          <Section title="Error states" id="errors">
            <Text size="sm" tone="muted">One component (<code>ErrorState</code>, ghost + code + title + message + actions + collapsed details) is used for static pages, Kratos errors, error boundaries and in-app fatal states. Copy lives in <code>lib/errorCatalog.ts</code>.</Text>
            <Grid cols={1} mdCols={2} gap={4}>
              {(['404', '429', '502', 'offline', 'room_not_found', '403'] as const).map((k) => (
                <Card key={k} data-testid={`ds-error-${k}`}>
                  <ErrorView view={{ ...ERROR_CATALOG[k], autoRetry: undefined }} compact />
                </Card>
              ))}
              <Card data-testid="ds-error-details">
                <ErrorView view={{ ...ERROR_CATALOG['500'], details: 'TypeError: cannot read properties of undefined', reference: 'req-7f3a9c' }} compact />
              </Card>
            </Grid>
          </Section>

          <Section title="Game components" id="game">
            <Panel title="Gems, cards, costs">
              <Inline gap={3} wrap>{(['white', 'blue', 'green', 'red', 'black', 'gold'] as const).map((g) => <GemIcon key={g} gem={g} size={40} />)}</Inline>
              <GemCounts tokens={{ ...emptyTokens(), white: 2, blue: 1, red: 3, gold: 1 }} size={24} />
              <Inline gap={3} wrap align="start">
                <MiniCard card={sampleCard} />
                <MiniCard hidden tier={3} />
                <CostPips cost={sampleCard.cost} />
              </Inline>
            </Panel>
            <Inline gap={2} wrap>
              <ToggleTile pressed={false} aria-label="Unselected tile">1</ToggleTile>
              <ToggleTile pressed badge={2} aria-label="Selected tile">2</ToggleTile>
              <PlayerCard active>Active player</PlayerCard>
            </Inline>
            <Panel title="Help: ExampleBox + HelpSection (How to play)">
              <ExampleBox caption="ExampleBox frames a small illustration with a caption.">
                <MiniCard card={sampleCard} />
                <GemIcon gem="gold" size={32} />
              </ExampleBox>
              <Inline gap={2} wrap>
                <HowToPlayButton />
                <HowToPlayButton variant="icon" />
              </Inline>
              <details>
                <summary className="cursor-pointer text-sm text-accent">Show the How to play content inline</summary>
                <div className="mt-3"><HowToPlayContent /></div>
              </details>
            </Panel>
            <Panel title="Landing game preview (scripted demo on the real 3D board)">
              <GamePreview className="w-full max-w-xl" />
            </Panel>
            <Card tone="raised"><Text size="sm" tone="muted">The 3D table (cards, tokens, nobles) is built in Three.js with procedural 8-bit textures; its palette is read from the same CSS tokens shown above.</Text></Card>
          </Section>
        </Stack>
      </Container>
      <Modal open={modal} onClose={() => setModal(false)} title="Example modal" footer={<Button block onClick={() => setModal(false)}>Done</Button>}>
        <Text>Modals trap focus, close on Esc and scroll internally on small screens.</Text>
      </Modal>
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Example sheet">
        <Box p={4}><Text>Sheets slide up from the bottom on phones.</Text></Box>
      </Sheet>
    </main>
  );
}
