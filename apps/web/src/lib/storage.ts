const ROOM_KEY = 'casper:room';

function ls(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function rememberRoom(id: string | null): void {
  const s = ls();
  if (!s) return;
  try {
    if (id) s.setItem(ROOM_KEY, id);
    else s.removeItem(ROOM_KEY);
  } catch {
    /* quota / private mode */
  }
}

export function recallRoom(): string | null {
  try {
    return ls()?.getItem(ROOM_KEY) ?? null;
  } catch {
    return null;
  }
}
