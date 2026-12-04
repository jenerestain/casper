# Casper web

Astro (static) + React islands + Tailwind v4 + Three.js + TypeScript.

```sh
npm ci
npm run dev          # http://localhost:4321 (needs the stack's nginx for /api, /.ory, /casper-config.js — easiest: run `docker compose up -d` and use :8088)
npm run typecheck    # astro check
npm run lint         # eslint
npm test             # vitest (unit + component)
npm run build        # static site in dist/
npm run e2e          # Playwright vs http://localhost:8088 (CASPER_URL to override); rebuild the web image first
```

* Runtime config (API key, base paths) is read from `/casper-config.js` (rendered by nginx) — never baked into the bundle.
* Design system: [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md) and the live `/design-system` page.
* e2e specs write screenshots to `../../docs/screenshots/`.
