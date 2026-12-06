import { useEffect, useState } from 'react';
import { Button, Container, Heading, Inline, Stack, Text, GemIcon, Card } from '../design-system';
import { Logo } from './Logo';
import { sessionState } from '../lib/kratos';
import { withErrorBoundary } from './errors/ErrorBoundary';
import { GamePreview } from './preview/GamePreview';
import { HowToPlayButton } from './help/HowToPlay';

function LandingUnguarded() {
  const [session, setSession] = useState<Awaited<ReturnType<typeof sessionState>> | undefined>(undefined);
  useEffect(() => {
    void sessionState().then(setSession);
  }, []);
  const user = session?.state === 'user' ? session.username : null;
  const guest = session?.state === 'guest';
  // Until the probe answers, lay the page out as for a guest (the common case) so nothing jumps.
  const wide = session === undefined || guest;
  return (
    <main>
      <Container size={wide ? 'lg' : 'md'} className="flex min-h-dvh flex-col justify-center py-8">
        <div className={wide ? 'grid items-center gap-8 sm:landscape:grid-cols-2 lg:grid-cols-2 lg:gap-12 sm:landscape:gap-6' : undefined}>
        <Stack gap={8} align="center" className="text-center">
          <Logo size="lg" />
          <Inline gap={3} justify="center" wrap>
            {(['white', 'blue', 'green', 'red', 'black', 'gold'] as const).map((g) => (
              <GemIcon key={g} gem={g} size={32} />
            ))}
          </Inline>
          <Stack gap={3} align="center">
            <Heading level={2} tone="default">
              Collect gems. Build your engine. Court the nobles.
            </Heading>
            <Text size="base" tone="muted" className="max-w-prose">
              A pixel-art card game for 2–4 players. First to 15 prestige wins — play on your phone or desktop, and pick up right where you left off if your connection drops.
            </Text>
          </Stack>
          <Card className="w-full max-w-sm" padding={5}>
            <Stack gap={3}>
              {session === undefined ? (
                <Text tone="muted" size="sm">
                  Checking session…
                </Text>
              ) : user ? (
                <>
                  <Text size="sm" tone="muted">
                    Welcome back, <b className="text-text">{user}</b>
                  </Text>
                  <a href="/lobby">
                    <Button block size="lg">
                      Enter lobby
                    </Button>
                  </a>
                </>
              ) : (
                <>
                  <a href="/auth/registration">
                    <Button block size="lg">
                      Create account
                    </Button>
                  </a>
                  <a href="/auth/login">
                    <Button block variant="secondary" size="lg">
                      Log in
                    </Button>
                  </a>
                </>
              )}
              <HowToPlayButton block />
            </Stack>
          </Card>
        </Stack>
        {guest ? <GamePreview className="w-full max-w-xl justify-self-center" /> : session === undefined ? <div aria-hidden className="min-h-96 w-full max-w-xl justify-self-center max-lg:hidden" /> : null}
        </div>
      </Container>
    </main>
  );
}

export default withErrorBoundary('landing', LandingUnguarded);
