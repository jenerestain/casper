import { getConfig } from './config';

// Avatars are loaded by <img>, which cannot send X-Api-Key. The API hands every authenticated
// client a read-only capability token (GET /api/me → avatar_token) that goes in the URL instead
// (docs/protocol.md §8). It is not the API key and opens nothing but avatar images.
let token = '';

export function setAvatarToken(t: string | undefined): void {
  if (t) token = t;
}

export function getAvatarToken(): string {
  return token;
}

/** URL of a user's picture, or undefined for "no picture" (callers fall back to initials). */
export function avatarSrc(userId: string | undefined, version: number | undefined): string | undefined {
  if (!userId || !version || version <= 0 || !token) return undefined;
  return `${getConfig().apiBase}/avatars/${encodeURIComponent(userId)}?v=${version}&t=${token}`;
}

/** Picture of a room member by user id (undefined = initials). Members carry the current `avatar_v`. */
export function memberAvatar(members: readonly { user_id: string; avatar_v?: number }[] | undefined, userId: string | undefined): string | undefined {
  const m = members?.find((x) => x.user_id === userId);
  return m ? avatarSrc(m.user_id, m.avatar_v) : undefined;
}

export const PRESET_COUNT = 8;

export function presetSrc(n: number): string | undefined {
  return token ? `${getConfig().apiBase}/avatars/presets/${n}?t=${token}` : undefined;
}

/** Client-side mirror of the server limits, so obvious mistakes fail before uploading. */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export function checkAvatarFile(file: { type: string; size: number }): string | null {
  if (!(AVATAR_TYPES as readonly string[]).includes(file.type)) return 'Use a PNG, JPEG or WebP picture.';
  if (file.size > AVATAR_MAX_BYTES) return 'The picture must be at most 2 MB.';
  if (file.size === 0) return 'That file is empty.';
  return null;
}
