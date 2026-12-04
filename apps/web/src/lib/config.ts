// Runtime configuration. The API key lives in /casper-config.js (rendered by nginx at container
// start from env), so it is never part of the built bundle.

export interface RuntimeConfig {
  apiBase: string;
  wsPath: string;
  kratosBase: string;
  apiKey: string;
  /** true when the server has SMTP configured: account recovery / email verification are offered */
  mailEnabled?: boolean;
}

const DEFAULTS: RuntimeConfig = { apiBase: '/api', wsPath: '/api/ws', kratosBase: '/.ory', apiKey: '' };

export const mailEnabled = (): boolean => getConfig().mailEnabled === true;

export function getConfig(): RuntimeConfig {
  const injected = typeof window !== 'undefined' ? window.__CASPER__ : undefined;
  return { ...DEFAULTS, ...(injected ?? {}) };
}

/**
 * ws:// or wss:// URL for the socket, derived from the page origin. The only query parameter is the
 * single-use `ticket` (see docs/protocol.md §4.1): the API key never appears in a URL.
 */
export function wsUrl(ticket?: string, cfg: RuntimeConfig = getConfig(), loc: Pick<Location, 'protocol' | 'host'> = window.location): string {
  const scheme = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  const q = ticket ? `?ticket=${encodeURIComponent(ticket)}` : '';
  return `${scheme}//${loc.host}${cfg.wsPath}${q}`;
}
