import { useEffect, useState } from 'react';
import { Button, Card, Container, Heading, Stack, Text } from '../../design-system';
import { Logo } from '../Logo';

export default function AuthError() {
  const [msg, setMsg] = useState<string>('Something went wrong with the sign-in flow.');
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('id');
    if (!id) return;
    void fetch(`/.ory/self-service/errors?id=${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' } })
      .then((r) => r.json())
      .then((j) => setMsg(j?.error?.reason ?? j?.error?.message ?? msg))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Container size="sm" className="flex min-h-dvh flex-col justify-center py-8">
      <Stack gap={6} align="center">
        <Logo />
        <Card className="w-full" padding={5}>
          <Stack gap={4}>
            <Heading level={2} tone="danger">
              Sign-in problem
            </Heading>
            <Text tone="muted">{msg}</Text>
            <a href="/auth/login">
              <Button block>Back to log in</Button>
            </a>
          </Stack>
        </Card>
      </Stack>
    </Container>
  );
}
