import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

// Static output: every page is a prerendered shell, islands hydrate on the client.
// Runtime config (API key etc.) comes from /casper-config.js, never from the bundle.
export default defineConfig({
  output: 'static',
  integrations: [react()],
  vite: { plugins: [tailwindcss()] },
  server: { host: true, port: 4321 },
  devToolbar: { enabled: false },
  build: { inlineStylesheets: 'auto' },
});
