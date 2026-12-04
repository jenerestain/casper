import { getConfig } from './config';

// Minimal typings for the parts of Ory Kratos self-service flows we render.
export type FlowKind = 'login' | 'registration' | 'recovery' | 'verification' | 'settings';

export interface UiText {
  id: number;
  text: string;
  type: 'info' | 'error' | 'success';
  context?: Record<string, unknown>;
}

export interface UiNode {
  type: 'input' | 'text' | 'img' | 'a' | 'script';
  group: string;
  attributes: {
    node_type: string;
    name?: string;
    type?: string;
    value?: unknown;
    required?: boolean;
    disabled?: boolean;
    autocomplete?: string;
    pattern?: string;
    maxlength?: number;
    text?: UiText;
    href?: string;
    title?: UiText;
  };
  messages: UiText[];
  meta: { label?: UiText };
}

export interface Flow {
  id: string;
  type: string;
  state?: string;
  expires_at?: string;
  ui: { action: string; method: string; nodes: UiNode[]; messages?: UiText[] };
}

export class FlowError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly body?: unknown,
  ) {
    super(message);
  }
}

const base = () => getConfig().kratosBase;

/** Kratos puts absolute URLs (public_url) in `ui.action`; stay same-origin so cookies keep working on any host. */
export function sameOriginAction(action: string, kratosBase = base()): string {
  try {
    const u = new URL(action, 'http://placeholder.invalid');
    return `${u.pathname}${u.search}`.startsWith(kratosBase) ? `${u.pathname}${u.search}` : `${kratosBase}${u.pathname}${u.search}`;
  } catch {
    return action;
  }
}

async function json(res: Response) {
  const t = await res.text();
  try {
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
}

const HEADERS = { Accept: 'application/json' };

export async function createFlow(kind: FlowKind, returnTo?: string): Promise<Flow> {
  const q = returnTo ? `?return_to=${encodeURIComponent(returnTo)}` : '';
  const res = await fetch(`${base()}/self-service/${kind}/browser${q}`, { credentials: 'same-origin', headers: HEADERS });
  const body = await json(res);
  if (!res.ok) throw new FlowError(res.status, `Could not start ${kind}`, body);
  return body as Flow;
}

export async function getFlow(kind: FlowKind, id: string): Promise<Flow> {
  const res = await fetch(`${base()}/self-service/${kind}/flows?id=${encodeURIComponent(id)}`, { credentials: 'same-origin', headers: HEADERS });
  const body = await json(res);
  if (!res.ok) throw new FlowError(res.status, `Flow ${kind} unavailable`, body);
  return body as Flow;
}

/** Turn `{ 'traits.email': 'a' }` into `{ traits: { email: 'a' } }` for Kratos' JSON decoder. */
export function nest(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    const parts = k.split('.');
    let cur = out;
    parts.forEach((p, i) => {
      if (i === parts.length - 1) cur[p] = v;
      else cur = (cur[p] ??= {}) as Record<string, unknown>;
    });
  }
  return out;
}

export type SubmitResult =
  | { kind: 'done'; body: unknown }
  | { kind: 'redirect'; to: string }
  | { kind: 'flow'; flow: Flow }
  | { kind: 'restart' };

export async function submitFlow(flow: Flow, values: Record<string, unknown>): Promise<SubmitResult> {
  const res = await fetch(sameOriginAction(flow.ui.action), {
    method: flow.ui.method || 'POST',
    credentials: 'same-origin',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(nest(values)),
  });
  const body = (await json(res)) as Record<string, unknown> | null;
  if (res.ok) return { kind: 'done', body };
  if (res.status === 400 && body && 'ui' in body) return { kind: 'flow', flow: body as unknown as Flow };
  if (res.status === 422 && body && typeof body.redirect_browser_to === 'string') return { kind: 'redirect', to: body.redirect_browser_to };
  if (res.status === 410 || res.status === 403) return { kind: 'restart' };
  throw new FlowError(res.status, 'Request failed', body);
}

export async function whoami(): Promise<{ identity?: { traits?: { username?: string; email?: string } } } | null> {
  try {
    const res = await fetch(`${base()}/sessions/whoami`, { credentials: 'same-origin', headers: HEADERS });
    if (!res.ok) return null;
    return (await res.json()) as never;
  } catch {
    return null;
  }
}

export async function logout(): Promise<void> {
  const res = await fetch(`${base()}/self-service/logout/browser`, { credentials: 'same-origin', headers: HEADERS });
  const body = (await json(res)) as { logout_url?: string } | null;
  if (body?.logout_url) {
    // logout_url is absolute (public base URL); use its path so we stay on the current origin.
    const u = new URL(body.logout_url, window.location.href);
    await fetch(`${u.pathname}${u.search}`, { credentials: 'same-origin', headers: HEADERS, redirect: 'manual' }).catch(() => undefined);
  }
  window.location.assign('/auth/login');
}

/** Only allow same-site relative return paths. */
export function safeReturn(raw: string | null | undefined, fallback = '/lobby'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  return raw;
}

export function loginUrl(returnTo?: string): string {
  return returnTo ? `/auth/login?return=${encodeURIComponent(returnTo)}` : '/auth/login';
}
