import { describe, expect, it } from 'vitest';
import { wsUrl, type RuntimeConfig } from './config';

const cfg: RuntimeConfig = { apiBase: '/api', wsPath: '/api/ws', kratosBase: '/.ory', apiKey: 'sekret-key' };

describe('wsUrl', () => {
  it('carries only the ticket, never the API key', () => {
    const u = wsUrl('abc 123', cfg, { protocol: 'https:', host: 'h.example' });
    expect(u).toBe('wss://h.example/api/ws?ticket=abc%20123');
    expect(u).not.toContain('sekret-key');
    expect(u).not.toContain('api_key');
  });
  it('has no query without a ticket', () => {
    expect(wsUrl(undefined, cfg, { protocol: 'http:', host: 'h:1' })).toBe('ws://h:1/api/ws');
  });
});
