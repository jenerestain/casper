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
* **Playing from a phone / another device:** see [Play from your phone / remote](#play-from-your-phone--remote).
* Web only: `docker compose up -d --build web` (multi-stage image: Astro build → nginx static server).

## Play from your phone / remote

Three settings in `.env` decide whether another device can log in and connect; the API prints the effective
WebSocket origin allow-list at startup (`docker compose logs api | grep -i origin`).

| Setting | What to put there |
|---|---|
| `CASPER_BIND_ADDR` | Address nginx listens on. `127.0.0.1` = this machine only; `0.0.0.0` = every interface; or your Tailscale IP (best: reachable only over the tailnet). |
| `CASPER_PUBLIC_URL` | The **exact origin** you type in the browser: scheme + host + port, no path, no trailing slash, e.g. `http://100.86.222.86:18088`. The API only accepts WebSocket upgrades whose `Origin` equals it, and Kratos builds its redirects and cookie scope from it. `localhost` vs `127.0.0.1` vs a LAN IP are different origins: a mismatch shows up as the socket failing with `403 origin_not_allowed` or login redirecting to the wrong host. |
| `KRATOS_DEV_FLAG` | Over plain **HTTP** on any host other than `localhost` browsers refuse `Secure` cookies, so login silently does not stick. Set `KRATOS_DEV_FLAG=--dev` for HTTP (Kratos then issues HTTP-compatible cookies; this is the services-2 setup). With **HTTPS** (a TLS terminator in front, `CASPER_PUBLIC_URL=https://…`) leave it empty. |

After changing them: `docker compose up -d --build` (recreates `api`, `kratos`, `nginx`). Open the same URL on every device.
Tuning the table's patience (all optional, seconds): `RECONNECT_GRACE_SECS` (default 180), `ABANDON_AFTER_SECS` (900, from the disconnect)
and `TURN_TIMEOUT_SECS` (0 = off), see `docs/protocol.md` §5.

## Deploy to services-2 (Tailscale development)

Run `./infra/scripts/deploy-services2.sh` from this checkout. It deploys committed `HEAD`
over SSH (`root@192.168.0.32`), builds only the `casper` Compose project, and waits for it
to become healthy. On first deploy it creates `/root/services/casper/.env` with fresh
secrets; later deploys reuse it and the database volumes.

Open **http://100.86.222.86:18088** with Tailscale connected, including on your phone.
Casper listens only on the server's Tailscale IPv4. This HTTP development deployment
uses Kratos `--dev` so browser cookies work; if clipboard access is unavailable, enter
the displayed room code manually.

Override the SSH target, server directory, or port with `CASPER_DEPLOY_HOST`,
`CASPER_DEPLOY_PATH`, or `CASPER_DEPLOY_PORT`. Choose a free port for the first deploy.
If the port or Tailscale IP changes, update the bind address, port and origin in the
server `.env` before redeploying.

## Develop / test

```sh
make test     # cargo test --workspace --include-ignored: WS integration against a throwaway Postgres container
make lint     # cargo fmt --check + clippy -D warnings
make web-check   # apps/web: typecheck + eslint + vitest + production build
make e2e         # Playwright (2 browser contexts, one iPhone 13) against the running stack; rebuild web first
```

Docs: [`docs/protocol.md`](docs/protocol.md) (REST + WebSocket contract), [`docs/architecture.md`](docs/architecture.md).
Secrets only ever come from environment variables; `.env.example` lists them with placeholders.
