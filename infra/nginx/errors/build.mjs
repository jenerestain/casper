// Generates the edge error pages from the web app's catalog + ghost art (single source of truth).
//   node infra/nginx/errors/build.mjs        (Node >= 22.18: runs the .ts imports directly)
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const lib = resolve(here, '../../../apps/web/src/lib');
const { ERROR_CATALOG, STATIC_PAGES } = await import(`${lib}/errorCatalog.ts`);
const { ghostSvg } = await import(`${lib}/ghostArt.ts`);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const LOGO = '<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M3 1h6v1h1v1h1v8h-1V10H9v1H8v-1H7v1H5v-1H4v1H3v-1H2V3h1z"/><rect x="4" y="4" width="1" height="2" fill="#110f1d"/><rect x="7" y="4" width="1" height="2" fill="#110f1d"/></svg>';

function action(a, cls) {
  if (!a) return '';
  return a.retry ? `<button type="button" id="retry" class="btn ${cls}">${esc(a.label)}</button>` : `<a class="btn ${cls}" href="${esc(a.href)}">${esc(a.label)}</a>`;
}

for (const key of STATIC_PAGES) {
  const s = ERROR_CATALOG[key];
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#110f1d">
<meta name="robots" content="noindex">
<title>${esc(s.title)} · Casper</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/_edge/error.css">
</head>
<body class="tone-${s.tone}" data-key="${key}" data-retry="${s.autoRetry ?? 0}">
<main class="wrap" data-testid="edge-error" data-code="${esc(s.code)}">
<a class="brand" href="/" aria-label="Casper home">${LOGO}<span>CASPER</span></a>
${ghostSvg(s.mood)}
<p class="code" data-testid="error-code">${esc(s.code)}</p>
<h1 id="title" tabindex="-1">${esc(s.title)}</h1>
<p class="msg">${esc(s.message)}</p>
${s.autoRetry ? '<p class="sr-only" id="announce" role="status" aria-live="polite"></p>\n<p class="status" id="countdown" aria-hidden="true"></p>\n<button type="button" id="stop" class="link">Stop retrying</button>' : ''}
<div class="actions">${action(s.primary, 'primary')}${action(s.secondary, '')}</div>
<details><summary>Details</summary><div class="detail">Reference: <span id="ref">${esc(s.code)}</span></div></details>
</main>
<script src="/_edge/retry.js"></script>
</body>
</html>
`;
  writeFileSync(resolve(here, `${key}.html`), html);
}
console.log(`wrote ${STATIC_PAGES.length} pages`);
