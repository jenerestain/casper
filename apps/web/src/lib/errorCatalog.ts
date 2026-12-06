// Single source of truth for every error screen (web app, static pages, Kratos, in-app states).
// Pure data, no imports: infra/nginx/errors/build.mjs reads this file to generate the edge pages.

export type GhostMood = 'lost' | 'sad' | 'sleepy' | 'shock' | 'blocked';
export type ErrorTone = 'danger' | 'warning' | 'info';

export type ErrorKey =
  | '401'
  | '403'
  | '404'
  | '429'
  | '500'
  | '502'
  | '503'
  | '504'
  | 'offline'
  | 'maintenance'
  | 'room_not_found'
  | 'game_not_found'
  | 'not_a_member'
  | 'room_full'
  | 'kicked'
  | 'unknown';

/** An action button: a link (`href`) or, with `retry`, "run the retry handler" (reload by default). */
export interface ErrorActionSpec {
  label: string;
  href?: string;
  retry?: boolean;
}

export interface ErrorSpec {
  key: ErrorKey;
  /** big status label, e.g. "404" */
  code: string;
  title: string;
  message: string;
  mood: GhostMood;
  tone: ErrorTone;
  primary: ErrorActionSpec;
  secondary?: ErrorActionSpec;
  /** seconds until the page retries on its own (server restarting / offline) */
  autoRetry?: number;
}

const HOME: ErrorActionSpec = { label: 'Back to lobby', href: '/lobby' };
const LOGIN: ErrorActionSpec = { label: 'Log in', href: '/auth/login' };
const RETRY: ErrorActionSpec = { label: 'Try again', retry: true };

export const ERROR_CATALOG: Record<ErrorKey, ErrorSpec> = {
  '401': { key: '401', code: '401', title: 'Session expired', message: 'Your session ended, so the ghosts forgot who you are. Log in again to pick up where you left off.', mood: 'blocked', tone: 'warning', primary: LOGIN, secondary: { label: 'Home', href: '/' } },
  '403': { key: '403', code: '403', title: 'Not your table', message: "You don't have a seat here. Ask the host for the room code, or head back to the lobby.", mood: 'blocked', tone: 'warning', primary: HOME, secondary: LOGIN },
  '404': { key: '404', code: '404', title: 'Lost in the haunt', message: "We couldn't find that page. It may have moved, or the link has a typo.", mood: 'lost', tone: 'info', primary: { label: 'Back to lobby', href: '/lobby' }, secondary: { label: 'Home', href: '/' } },
  '429': { key: '429', code: '429', title: 'Slow down a little', message: "You're sending requests faster than the ghosts can read them. Take a breath and try again in a moment.", mood: 'shock', tone: 'warning', primary: RETRY, secondary: { label: 'Home', href: '/' }, autoRetry: 15 },
  '500': { key: '500', code: '500', title: 'Something spooked us', message: 'Something went wrong on our side. It is not your fault. Try again, or come back in a minute.', mood: 'sad', tone: 'danger', primary: RETRY, secondary: { label: 'Home', href: '/' } },
  '502': { key: '502', code: '502', title: 'Casper is restarting', message: "We're updating Casper right now. Hold tight, we'll reconnect you automatically.", mood: 'sleepy', tone: 'warning', primary: RETRY, secondary: { label: 'Home', href: '/' }, autoRetry: 10 },
  '503': { key: '503', code: '503', title: 'Casper is restarting', message: "We're updating Casper right now. Hold tight, we'll reconnect you automatically.", mood: 'sleepy', tone: 'warning', primary: RETRY, secondary: { label: 'Home', href: '/' }, autoRetry: 10 },
  '504': { key: '504', code: '504', title: 'That took too long', message: "Casper didn't answer in time. It may be busy or restarting. We'll try again automatically.", mood: 'sleepy', tone: 'warning', primary: RETRY, secondary: { label: 'Home', href: '/' }, autoRetry: 10 },
  offline: { key: 'offline', code: 'OFFLINE', title: "You're offline", message: "Your device lost its connection. We'll reconnect as soon as it's back.", mood: 'sad', tone: 'warning', primary: RETRY, secondary: { label: 'Home', href: '/' }, autoRetry: 5 },
  maintenance: { key: 'maintenance', code: 'MAINTENANCE', title: 'Back soon', message: "Casper is getting some care and will be right back. This page checks again by itself, so you can leave it open.", mood: 'sleepy', tone: 'info', primary: RETRY, autoRetry: 30 },
  room_not_found: { key: 'room_not_found', code: '404', title: 'Table not found', message: "That room doesn't exist or was closed. Check the code, or start a new table.", mood: 'lost', tone: 'info', primary: HOME },
  game_not_found: { key: 'game_not_found', code: '404', title: 'Game not found', message: "That game isn't running any more. It may have finished or been abandoned.", mood: 'lost', tone: 'info', primary: HOME },
  not_a_member: { key: 'not_a_member', code: '403', title: 'Not your table', message: "You're not seated at this table. Ask the host for the room code to join.", mood: 'blocked', tone: 'warning', primary: HOME },
  room_full: { key: 'room_full', code: '409', title: 'Table is full', message: 'Every seat at that table is taken. Ask the host to make room, or start your own.', mood: 'blocked', tone: 'warning', primary: HOME },
  kicked: { key: 'kicked', code: 'KICKED', title: 'Removed from the table', message: 'The host removed you from this table, so you cannot rejoin it. You can still join another one or start your own.', mood: 'blocked', tone: 'warning', primary: { label: 'Back to lobby', href: '/lobby' } },
  unknown: { key: 'unknown', code: 'OOPS', title: 'Something went wrong', message: 'An unexpected error stopped this screen. Reloading usually fixes it.', mood: 'sad', tone: 'danger', primary: RETRY, secondary: HOME },
};

/** Static pages the web build emits at /error/<slug>; the edge nginx generates the same set. */
export const STATIC_PAGES: ErrorKey[] = ['401', '403', '404', '429', '500', '502', '503', '504', 'offline', 'maintenance'];

export function errorSpec(key: string | undefined): ErrorSpec {
  return ERROR_CATALOG[(key ?? 'unknown') as ErrorKey] ?? ERROR_CATALOG.unknown;
}
