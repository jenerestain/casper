// Runtime configuration. The API key lives in /casper-config.js (rendered by nginx at container
// start from env), so it is never part of the built bundle.

export interface RuntimeConfig {
  apiBase: string;
  wsPath: string;
  kratosBase: string;
  apiKey: string;
}

const DEFAULTS: RuntimeConfig = { apiBase: '/api', wsPath: '/api/ws', kratosBase: '/.ory', apiKey: '' };

export function getConfig(): RuntimeConfig {
  const injected = typeof window !== 'undefined' ? window.__CASPER__ : undefined;
  return { ...DEFAULTS, ...(injected ?? {}) };
}

/** ws:// or wss:// URL for the socket, derived from the page origin. */
export function wsUrl(cfg: RuntimeConfig = getConfig(), loc: Pick<Location, 'protocol' | 'host'> = window.location): string {
  const scheme = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  const q = cfg.apiKey ? `?api_key=${encodeURIComponent(cfg.apiKey)}` : '';
  return `${scheme}//${loc.host}${cfg.wsPath}${q}`;
}
