# Casper

Multiplayer online gem-trading card game (2–4 players, 15 prestige triggers the final round).
Rust (Axum) API + WebSockets, Postgres, Ory Kratos, nginx, Docker Compose; Astro + React + Tailwind + Three.js frontend in [`apps/web`](apps/web) (pixel-art design system: [`DESIGN_SYSTEM.md`](apps/web/DESIGN_SYSTEM.md)).

## Run locally

```sh
make env                       # creates .env with random secrets (git-ignored)
docker compose up -d --build   # nginx on http://127.0.0.1:8088
make smoke                     # curl checks through nginx
```

* App `/`, API `/api` (needs `X-Api-Key`, see `.env`), Kratos `/.ory/`.
* Change the bind address/port in `.env` (`CASPER_BIND_ADDR`, `CASPER_HTTP_PORT`), e.g. to a Tailscale IP.
* Optional mail catcher: `docker compose -f docker-compose.yml -f docker-compose.dev.yml --profile mail up -d` (UI on 127.0.0.1:4436).
* Reset everything: `docker compose down -v`.
* **Playing from a phone / another device:** set `CASPER_BIND_ADDR=0.0.0.0` (or your Tailscale IP) and `CASPER_PUBLIC_URL=http://<that-address>:8088` in `.env`
  (the API's `ALLOWED_ORIGINS` and Kratos use it), then `docker compose up -d --build`. Open that same URL on every device.
* Web only: `docker compose up -d --build web` (multi-stage image: Astro build → nginx static server).

## Develop / test

```sh
make test     # cargo test --workspace incl. WS integration (starts a throwaway Postgres)
make lint     # clippy -D warnings
make web-check   # apps/web: typecheck + eslint + vitest + production build
make e2e         # Playwright (2 browser contexts, one iPhone 13) against the running stack; rebuild web first
```

Docs: [`docs/protocol.md`](docs/protocol.md) (REST + WebSocket contract), [`docs/architecture.md`](docs/architecture.md).
Secrets only ever come from environment variables; `.env.example` lists them with placeholders.
