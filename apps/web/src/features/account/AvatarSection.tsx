import { useRef, useState } from 'react';
import { Avatar, Button, Grid, Inline, Stack, Text, ToggleTile, useToast } from '../../design-system';
import { api } from '../../lib/api';
import { avatarSrc, checkAvatarFile, PRESET_COUNT, presetSrc } from '../../lib/avatar';
import { describeError } from '../../lib/errors';
import type { Profile } from '../../lib/protocol';

/** Change / remove the profile picture: upload (server pixelates it), pick a preset, or fall back to initials. */
export function AvatarSection({ me, onProfile }: { me: Profile; onProfile: (p: Profile) => void }) {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);

  const run = async (key: string, fn: () => Promise<Profile>, done: string, preset: number | null = null) => {
    setBusy(key);
    setError(null);
    try {
      onProfile(await fn());
      setChosen(preset);
      toast.success(done);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  };

  const onFile = (f: File | undefined) => {
    if (file.current) file.current.value = ''; // allow re-picking the same file
    if (!f) return;
    const problem = checkAvatarFile(f);
    if (problem) return setError(problem);
    void run('upload', () => api.uploadAvatar(f), 'Picture updated');
  };

  return (
    <Stack gap={4} data-testid="settings-avatar">
      <Inline gap={4} wrap>
        <Avatar name={me.display_name} src={avatarSrc(me.id, me.avatar_v)} size="xl" />
        <Stack gap={2} className="min-w-0 flex-1">
          <Inline gap={2} wrap>
            <Button variant="primary" loading={busy === 'upload'} onClick={() => file.current?.click()} data-testid="avatar-upload">
              Upload picture
            </Button>
            <Button variant="secondary" disabled={me.avatar_v === 0} loading={busy === 'remove'} onClick={() => void run('remove', () => api.removeAvatar(), 'Picture removed')} data-testid="avatar-remove">
              Remove
            </Button>
          </Inline>
          <Text size="xs" tone="faint">
            PNG, JPEG or WebP, up to 2 MB. It is cropped to a square and turned into 64×64 pixel art.
          </Text>
        </Stack>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-label="Choose a picture" data-testid="avatar-file" onChange={(e) => onFile(e.target.files?.[0])} />
      </Inline>
      {error ? (
        <Text size="sm" tone="danger" role="alert" data-testid="avatar-error">
          {error}
        </Text>
      ) : null}
      <Stack gap={2}>
        <Text size="xs" tone="muted" weight="bold">
          Or pick one
        </Text>
        <Grid cols={4} gap={2} role="group" aria-label="Preset pictures">
          {Array.from({ length: PRESET_COUNT }, (_, i) => i + 1).map((n) => (
            <ToggleTile key={n} pressed={chosen === n} disabled={busy !== null} aria-label={`Preset picture ${n}`} onClick={() => void run(`preset-${n}`, () => api.chooseAvatarPreset(n), 'Picture updated', n)} data-testid={`avatar-preset-${n}`}>
              <img src={presetSrc(n)} alt="" width={64} height={64} className="pixelated size-10 rounded-sm" />
            </ToggleTile>
          ))}
        </Grid>
      </Stack>
    </Stack>
  );
}
