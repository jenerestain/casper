import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

// Static output: every page is a prerendered shell, islands hydrate on the client.
// Runtime config (API key etc.) comes from /casper-config.js, never from the bundle.
export default defineConfig({
  output: 'static',
  integrations: [react()],
  // assetsInlineLimit 0: never inline fonts as data: URIs (CSP font-src 'self' would block them).
  vite: { plugins: [tailwindcss()], build: { assetsInlineLimit: 0 } },
  server: { host: true, port: 4321 },
  devToolbar: { enabled: false },
  build: { inlineStylesheets: 'auto' },
});
