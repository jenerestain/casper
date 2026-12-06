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
  /** recovery: choose_method → sent_email → passed_challenge; settings: show_form → success */
  state?: string;
  expires_at?: string;
  return_to?: string;
  refresh?: boolean;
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

export interface CreateFlowOptions {
  /** same-origin path to come back to after the flow (Kratos wants an absolute allow-listed URL; we build it) */
  returnTo?: string;
  /** login only: re-authenticate an existing session (privileged settings actions) */
  refresh?: boolean;
}

export async function createFlow(kind: FlowKind, opts: CreateFlowOptions = {}): Promise<Flow> {
  const q = new URLSearchParams();
  if (opts.returnTo) q.set('return_to', `${location.origin}${safeReturn(opts.returnTo)}`);
  if (opts.refresh) q.set('refresh', 'true');
  const qs = q.toString();
  const res = await fetch(`${base()}/self-service/${kind}/browser${qs ? `?${qs}` : ''}`, { credentials: 'same-origin', headers: HEADERS });
  const body = await json(res);
  if (!res.ok) throw new FlowError(res.status, `Could not start ${kind}`, body);
  return body as Flow;
}

/** Kratos error id inside an error body (`{error:{id}}`), if any. */
export function kratosErrorId(body: unknown): string | undefined {
  const id = (body as { error?: { id?: unknown } } | null)?.error?.id;
  return typeof id === 'string' ? id : undefined;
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
  /** privileged action needs a fresh login (`session_refresh_required`): send the user to re-authenticate */
  | { kind: 'reauth' }
  | { kind: 'restart' };

const isFlow = (b: unknown): b is Flow => !!b && typeof b === 'object' && 'ui' in b && 'id' in b;

export async function submitFlow(flow: Flow, values: Record<string, unknown>): Promise<SubmitResult> {
  const res = await fetch(sameOriginAction(flow.ui.action), {
    method: flow.ui.method || 'POST',
    credentials: 'same-origin',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(nest(values)),
  });
  const body = (await json(res)) as Record<string, unknown> | null;
  // Successful settings/recovery steps answer 200 with the *next state of the same flow* (e.g. recovery
  // `sent_email` with the code field, settings `success`): render it instead of starting over.
  if (res.ok) return isFlow(body) ? { kind: 'flow', flow: body } : { kind: 'done', body };
  if (res.status === 400 && isFlow(body)) return { kind: 'flow', flow: body };
  if (res.status === 422 && body && typeof body.redirect_browser_to === 'string') return { kind: 'redirect', to: body.redirect_browser_to };
  if (res.status === 403 && kratosErrorId(body) === 'session_refresh_required') return { kind: 'reauth' };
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

/** Session probe for the landing page: only a 401 means "not logged in"; anything else is `unknown`. */
export async function sessionState(): Promise<{ state: 'user'; username: string } | { state: 'guest' } | { state: 'unknown' }> {
  try {
    const res = await fetch(`${base()}/sessions/whoami`, { credentials: 'same-origin', headers: HEADERS });
    if (res.status === 401) return { state: 'guest' };
    if (!res.ok) return { state: 'unknown' };
    const w = (await res.json()) as { identity?: { traits?: { username?: string } } };
    return { state: 'user', username: w.identity?.traits?.username ?? 'player' };
  } catch {
    return { state: 'unknown' };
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

/**
 * Resolve `raw` to a same-origin `path?query#hash`, or null. Parse-based: browsers strip tab/CR/LF inside URLs
 * ("/\t/evil.com" navigates to evil.com), so anything with control characters, spaces or backslashes is rejected
 * up front, and the parsed origin must equal ours. Absolute URLs are only considered with `allowAbsolute`.
 */
export function sameOriginPath(raw: unknown, opts: { allowAbsolute?: boolean } = {}): string | null {
  if (typeof raw !== 'string' || !raw || raw.length > 2048) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f-\u009f\\]/.test(raw)) return null;
  const relative = raw.startsWith('/') && !raw.startsWith('//');
  if (!relative && !(opts.allowAbsolute && /^https?:\/\//i.test(raw))) return null;
  const origin = typeof location !== 'undefined' && location.origin && location.origin !== 'null' ? location.origin : 'http://localhost';
  try {
    const u = new URL(raw, origin);
    if (u.origin !== origin) return null;
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return null;
  }
}

/** Only allow same-site relative return paths. */
export function safeReturn(raw: string | null | undefined, fallback = '/lobby'): string {
  return sameOriginPath(raw) ?? fallback;
}

export function loginUrl(returnTo?: string): string {
  return returnTo ? `/auth/login?return=${encodeURIComponent(returnTo)}` : '/auth/login';
}

/** Login page that re-authenticates the current session, then comes back to `returnTo` (privileged settings). */
export function reauthUrl(returnTo: string): string {
  return `/auth/login?refresh=true&return=${encodeURIComponent(returnTo)}`;
}
