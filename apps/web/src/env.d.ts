/// <reference path="../.astro/types.d.ts" />

interface CasperRuntimeConfig {
  apiBase: string;
  wsPath: string;
  kratosBase: string;
  apiKey: string;
  mailEnabled?: boolean;
}

interface Window {
  __CASPER__?: CasperRuntimeConfig;
}
