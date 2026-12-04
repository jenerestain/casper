import { useEffect, useState } from 'react';
import { Button, Container, Heading, Inline, Stack, Text, GemIcon, Card } from '../design-system';
import { Logo } from './Logo';
import { whoami } from '../lib/kratos';
import { withErrorBoundary } from './errors/ErrorBoundary';

function LandingUnguarded() {
  const [user, setUser] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    void whoami().then((w) => setUser(w ? (w.identity?.traits?.username ?? 'player') : null));
  }, []);
  return (
    <main>
      <Container size="md" className="flex min-h-dvh flex-col justify-center py-8">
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
              {user === undefined ? (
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
            </Stack>
          </Card>
        </Stack>
      </Container>
    </main>
  );
}

export default withErrorBoundary('landing', LandingUnguarded);
