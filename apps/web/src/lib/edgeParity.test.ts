import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_CATALOG, STATIC_PAGES } from './errorCatalog';

const edge = resolve(__dirname, '../../../../infra/nginx/errors');

// The edge pages are generated (infra/nginx/errors/build.mjs) from the catalog: fail when they are stale.
describe.skipIf(!existsSync(edge))('edge error pages', () => {
  it.each(STATIC_PAGES)('%s.html matches the catalog (run node infra/nginx/errors/build.mjs)', (key) => {
    const html = readFileSync(resolve(edge, `${key}.html`), 'utf8');
    const s = ERROR_CATALOG[key];
    expect(html).toContain(`<title>${s.title} · Casper</title>`);
    expect(html).toContain(`data-retry="${s.autoRetry ?? 0}"`);
    expect(html).toContain('/_edge/error.css');
    expect(html).not.toMatch(/https?:\/\//);
    // message + actions come from the same catalog entry
    const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    expect(html).toContain(`<p class="msg">${esc(s.message)}</p>`);
    for (const a of [s.primary, s.secondary]) {
      if (!a) continue;
      expect(html).toContain(a.retry ? `id="retry" class="btn ${a === s.primary ? 'primary' : ''}">${esc(a.label)}</button>` : `href="${esc(a.href!)}">${esc(a.label)}</a>`);
    }
    expect(html.includes('id="stop"')).toBe(!!s.autoRetry);
  });
  it('mirrors the colour tokens of global.css', () => {
    const css = readFileSync(resolve(edge, 'error.css'), 'utf8');
    const tokens = readFileSync(resolve(__dirname, '../styles/global.css'), 'utf8');
    for (const name of ['bg', 'surface', 'line', 'text', 'muted', 'primary', 'primary-strong', 'on-primary', 'danger', 'warning', 'info']) {
      const re = new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'i');
      expect(css.match(re)?.[1]?.toLowerCase(), name).toBe(tokens.match(re)?.[1]?.toLowerCase());
    }
  });
});
