// Maps raw failures (API / Kratos / thrown errors) to the friendly error screens in errorCatalog.ts.
import { ApiError } from './api';
import { sameOriginPath } from './kratos';
import { ERROR_CATALOG, errorSpec, type ErrorKey, type ErrorSpec } from './errorCatalog';

export interface ErrorView extends ErrorSpec {
  /** technical text for the collapsed Details */
  details?: string;
  /** support reference id */
  reference?: string;
}

/** Fatal API errors worth a full in-app error state (vs. a toast for a rejected form). */
export function keyForApiError(e: ApiError, online = typeof navigator === 'undefined' || navigator.onLine): ErrorKey {
  if (e.code === 'network' || e.status === 0) return online ? '503' : 'offline';
  switch (e.code) {
    case 'room_not_found':
      return 'room_not_found';
    case 'game_not_found':
      return 'game_not_found';
    case 'not_a_member':
    case 'forfeited':
      return 'not_a_member';
    case 'kicked_from_room':
      return 'kicked';
    case 'room_full':
      return 'room_full';
  }
  if (e.status === 401) return '401';
  if (e.status === 403) return '403';
  if (e.status === 404) return '404';
  if (e.status === 429) return '429';
  if (e.status === 502 || e.status === 503 || e.status === 504) return String(e.status) as ErrorKey;
  if (e.status >= 500) return '500';
  return 'unknown';
}

/** Any thrown value -> error view. Non-API errors become the generic "unknown" screen with the message as details. */
export function viewForError(e: unknown): ErrorView {
  if (e instanceof ApiError) {
    return { ...ERROR_CATALOG[keyForApiError(e)], details: `${e.code} (HTTP ${e.status || 'n/a'}): ${e.message}`, reference: e.code };
  }
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return { ...ERROR_CATALOG.unknown, details: msg };
}

type KratosEntry = Pick<ErrorSpec, 'title' | 'message' | 'mood' | 'tone' | 'primary' | 'secondary'>;

const START_OVER = { label: 'Start over', href: '/auth/login' };
const LOGIN_AGAIN = { label: 'Log in again', href: '/auth/login' };
const HOME = { label: 'Home', href: '/' };

/** Friendly copy + the right next action for the Kratos error ids the browser flows can end in. */
export const KRATOS_ERRORS: Record<string, KratosEntry> = {
  security_csrf_violation: { title: 'Security check failed', message: "We couldn't verify that this form came from you. It may have been open in another tab, or your cookies were cleared. Start again and it should work.", mood: 'blocked', tone: 'warning', primary: START_OVER, secondary: HOME },
  session_expired: { title: 'Session expired', message: 'You were signed out because your session ended. Log in again to continue.', mood: 'blocked', tone: 'warning', primary: LOGIN_AGAIN, secondary: HOME },
  session_inactive: { title: 'Session expired', message: 'You were signed out because your session ended. Log in again to continue.', mood: 'blocked', tone: 'warning', primary: LOGIN_AGAIN, secondary: HOME },
  self_service_flow_expired: { title: 'That form timed out', message: 'Forms stay valid for a limited time and this one ran out. Start again; it only takes a moment.', mood: 'sleepy', tone: 'warning', primary: START_OVER, secondary: HOME },
  self_service_flow_replaced: { title: 'Started somewhere else', message: 'You opened a newer sign-in form in another tab, so this one was replaced. Continue there, or start again here.', mood: 'lost', tone: 'info', primary: START_OVER, secondary: HOME },
  browser_location_change_required: { title: 'One more step', message: 'Your browser has to move on to a different page to continue. If nothing happens, press Continue.', mood: 'lost', tone: 'info', primary: { label: 'Continue', href: '/auth/login' }, secondary: HOME },
  session_refresh_required: { title: 'Confirm it is you', message: 'This is a sensitive change, so please log in once more before we continue.', mood: 'blocked', tone: 'warning', primary: { label: 'Log in again', href: '/auth/login?refresh=true&return=%2Fsettings' }, secondary: HOME },
  session_aal2_required: { title: 'Extra verification needed', message: 'Please complete the second verification step to continue.', mood: 'blocked', tone: 'warning', primary: LOGIN_AGAIN, secondary: HOME },
  session_already_available: { title: "You're already logged in", message: 'There is nothing to do here: you already have an active session.', mood: 'lost', tone: 'info', primary: { label: 'Go to lobby', href: '/lobby' } },
  self_service_flow_return_to_forbidden: { title: "We can't send you there", message: 'The page this link tried to return you to is not allowed. Continue to the lobby instead.', mood: 'blocked', tone: 'warning', primary: { label: 'Go to lobby', href: '/lobby' }, secondary: HOME },
  security_identity_mismatch: { title: 'Wrong account', message: 'This link belongs to a different account than the one you are using. Log in with the right account and try again.', mood: 'blocked', tone: 'warning', primary: LOGIN_AGAIN, secondary: HOME },
  system_error: { title: 'Sign-in is having trouble', message: "Our sign-in service hit a problem. It's not your fault. Try again in a moment.", mood: 'sad', tone: 'danger', primary: { label: 'Try again', href: '/auth/login' }, secondary: HOME },
};

const KRATOS_FALLBACK: KratosEntry = { title: 'Sign-in problem', message: 'Something went wrong with the sign-in flow. Start again; if it keeps happening, wait a minute and retry.', mood: 'sad', tone: 'danger', primary: START_OVER, secondary: HOME };
const KRATOS_GONE: KratosEntry = { title: 'This link has expired', message: 'We could not find that sign-in error. The link may be old or already used. Start again.', mood: 'lost', tone: 'info', primary: START_OVER, secondary: HOME };

export interface KratosErrorBody {
  id?: string;
  error?: { id?: string; code?: number; status?: string; reason?: string; message?: string; debug?: string; details?: { redirect_browser_to?: unknown } };
}

/**
 * Map a Kratos error container (`/self-service/errors?id=…`) to an error view.
 * `containerId` is the `?id=` from the URL and doubles as the support reference.
 * `body === null` means the container could not be fetched (expired / unknown id).
 */
export function kratosErrorView(body: KratosErrorBody | null, containerId?: string | null, fetchFailed = false): ErrorView {
  const errId = body?.error?.id;
  const entry = errId && KRATOS_ERRORS[errId] ? KRATOS_ERRORS[errId]! : !body && !fetchFailed ? KRATOS_GONE : KRATOS_FALLBACK;
  const code = body?.error?.code ? String(body.error.code) : 'AUTH';
  const redirect = body?.error?.details?.redirect_browser_to;
  const target = errId === 'browser_location_change_required' ? sameOriginPath(redirect, { allowAbsolute: true }) : null;
  const primary = target ? { ...entry.primary, href: target } : entry.primary;
  const reason = body?.error?.reason ?? body?.error?.message;
  const details = [errId && `id: ${errId}`, reason && `reason: ${reason}`].filter(Boolean).join('\n') || undefined;
  return { ...errorSpec('unknown'), ...entry, primary, key: 'unknown', code, details, reference: containerId ?? undefined };
}
