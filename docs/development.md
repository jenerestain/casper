# Developing Casper

Casper uses a Rust (Axum) API with WebSockets, Postgres, Ory Kratos, nginx,
and Docker Compose. The [frontend](../apps/web) uses Astro, React, Tailwind, and
Three.js. See the [pixel-art design system](../apps/web/DESIGN_SYSTEM.md).

## Run locally

```sh
make env                       # creates .env with random secrets (git-ignored)
docker compose up -d --build
make smoke                     # curl checks through nginx
```

- Open [http://localhost:8088](http://localhost:8088). The app is at `/`,
  the API is at `/api` (needs `X-Api-Key`, see `.env`), and Kratos is at `/.ory/`.
- Change the bind address or port with `CASPER_BIND_ADDR` or `CASPER_HTTP_PORT`
  in `.env`. Update `CASPER_PUBLIC_URL` to match the browser URL.
- For recovery and verification emails, set `KRATOS_COURIER_SMTP_URI` (and
  `KRATOS_COURIER_FROM`) in `.env`. Without SMTP, "Forgot password" and email
  verification are switched off rather than left to dead-end.
- Maintenance mode without restarting nginx: `infra/scripts/maintenance.sh on|off|status` (a flag file in
  `infra/maintenance/`). Every proxied route answers 503 + the maintenance page; `/healthz` stays 200. See
  [errors](errors.md).
- Tunnel / Pangolin / load-balancer health checks should target `/healthz` (always 200 from nginx itself), not `/`:
  during deploys and maintenance `/` is a deliberate 503 and the check would take the whole site offline.
- Behind a reverse proxy, set `CASPER_TRUSTED_PROXY_CIDR` (and `CASPER_TRUSTED_PROXY_CHAIN_CIDRS` for extra hops)
  correctly. nginx rate limits are per client IP taken from `X-Forwarded-For` only for trusted peers; if the
  trust config is wrong every visitor shares the proxy's address and one shared limit (page routes allow a burst of 120).
- `docker compose down -v` resets everything, including database volumes.
- Web only: `docker compose up -d --build web` (Astro builds static files that
  nginx serves).

## Play from your phone or another device

These settings in `.env` determine whether another device can log in and
connect. The API prints the effective WebSocket origin allowlist at startup
(`docker compose logs api | grep -i origin`).

| Setting | What to put there |
| --- | --- |
| `CASPER_BIND_ADDR` | The address nginx listens on. `127.0.0.1` means this machine only; `0.0.0.0` means all interfaces. For a private game, use the host's LAN or tailnet IP. |
| `CASPER_PUBLIC_URL` | The exact origin you open in the browser: scheme, host, and port, with no path or trailing slash (for example, `http://game.example.test:8088`). Kratos uses it for browser flows, redirects, and cookie scope. |
| `ALLOWED_ORIGINS` | Optional comma-separated WebSocket origin allowlist. Defaults to `CASPER_PUBLIC_URL`; a mismatch can cause `403 origin_not_allowed`. Adding an origin does not change Kratos's browser URL. |
| `KRATOS_DEV_FLAG` | For plain HTTP on a non-localhost address, set `--dev` so Kratos issues HTTP-compatible cookies. For HTTPS behind a TLS terminator, leave it empty and use `https://` in `CASPER_PUBLIC_URL`. |

After changing the settings, run `docker compose up -d --build` to recreate
the affected services. Open the same URL on every device.

The optional timing settings are in seconds: `RECONNECT_GRACE_SECS` (180 by
default), `ABANDON_AFTER_SECS` (900 since disconnect), and `TURN_TIMEOUT_SECS`
(0 means off). See [the protocol docs](protocol.md) for details.

## Deploy to a remote development host

Set these environment variables and run `./infra/scripts/deploy-remote.sh`
from the checkout:

| Variable | Value |
| --- | --- |
| `CASPER_DEPLOY_HOST` | SSH destination, such as `user@host.example.test`. |
| `CASPER_DEPLOY_PATH` | Absolute installation directory on the remote host. |
| `CASPER_DEPLOY_BIND_ADDR` | IPv4 address assigned to the remote host, such as its LAN or tailnet IP. Use an address reachable by the players. |
| `CASPER_DEPLOY_PORT` | TCP port for Casper; choose a free port on the first deploy. |
| `CASPER_DEPLOY_PUBLIC_URL` | Optional HTTPS origin for a tunnel or reverse proxy. Without it the script uses `http://<bind-address>:<port>`. |

The script sends the committed `HEAD` over SSH, builds only the `casper` Compose
project, and waits for it to become healthy. The first deploy creates a remote
`.env` with fresh secrets; later deploys reuse it and the database volumes.

For a direct deployment, open `http://<bind-address>:<port>` from a device
that can reach the host.
This HTTP development deployment binds to the chosen IPv4 address and uses
Kratos `--dev` for HTTP-compatible cookies. If clipboard access is unavailable,
enter the room code manually. If the IP or port changes, update the bind address,
port, and origin in the remote `.env` before redeploying.

### Connect a tunnel on the same Docker host

For a tunnel client such as Pangolin's Newt, set
`CASPER_PROXY_NETWORK=<existing-network-name>` in the deployment `.env` to
the Docker network the tunnel client already uses. The remote deploy script
automatically includes the proxy overlay when that setting is present in
the remote `.env`. If you run Compose directly, include the overlay:

```sh
docker compose -f docker-compose.yml -f docker-compose.proxy.yml up -d --build
```

Point the tunnel resource at **`casper-nginx:80`** over HTTP. Only Casper's
nginx joins the external network; it also keeps its normal host port binding
and its connection to the private Casper network. To disconnect the tunnel,
remove the `CASPER_PROXY_NETWORK` line and redeploy without the overlay.

The first remote deploy creates `.env` but cannot reach the tunnel yet:
the overlay is only included once `CASPER_PROXY_NETWORK` (and, for HTTPS,
`CASPER_TRUSTED_PROXY_CIDR`) are in the remote `.env`. With an `https://`
`CASPER_DEPLOY_PUBLIC_URL` the first run therefore stops at the proxy-trust
check after writing `.env`; edit it, then deploy again.

After every deploy the script runs `infra/scripts/verify-stack.sh` against
`http://<bind>:<port>` (through nginx): `/api/health` must answer 200,
`POST /api/ws/ticket` without credentials must answer 401, and the web and
Kratos routes must answer 200. A failure prints the nginx log tail and exits
non-zero. nginx resolves `api`, `web` and `kratos` per request through Docker's
DNS (10 s cache), so recreating those containers needs no nginx restart.

### Behind a tunnel / reverse proxy with HTTPS

1. In the deployment `.env`, set `CASPER_PUBLIC_URL=https://game.example.test`
   (use your public origin) and remove `KRATOS_DEV_FLAG` or leave it empty.
   Kratos uses that HTTPS origin for browser flows and sends Secure, host-only
   cookies with `SameSite=Lax`. Browser sign-in uses the public origin, even if
   the direct HTTP port is still reachable.
2. Set `CASPER_TRUSTED_PROXY_CIDR` (**required**: `infra/scripts/deploy-preflight.sh`
   makes the remote deploy refuse when `CASPER_PROXY_NETWORK` is set or the public URL is
   `https://` and this is unset, `127.0.0.1/32` or a `/0`) to the TCP peer that forwards traffic to
   nginx, preferably its address as a `/32` (IPv4) or `/128` (IPv6).
   Trust only a **pinned proxy IP** (give the proxy container a fixed address) or
   a **dedicated proxy network** that nothing else joins. Do not trust a shared Docker
   network's subnet: Docker reassigns addresses on shared networks, so the trusted
   address can silently move to another container (or a neighbour could spoof
   `X-Forwarded-For`). Update the setting and recreate nginx if the peer address changes.
   nginx uses trusted `X-Forwarded-For` for per-client limits and accepts
   `X-Forwarded-Proto` from the same trusted peer.
   If the immediate proxy appends another trusted proxy's IP (such as a CDN)
   to `X-Forwarded-For`, list that proxy's published ranges in
   `CASPER_TRUSTED_PROXY_CHAIN_CIDRS` (comma-separated). nginx then skips those
   hops when walking the chain from right to left. Only include proxies that
   validate the forwarded client address; restrict backend access to the
   immediate proxy and intentional private bindings.
   *Cloudflare ranges in the chain:* Cloudflare appends the connecting client's
   address as given, and a client can put its own `X-Forwarded-For` in front of
   it, so trusting Cloudflare's ranges lets a client **spoof the IP that nginx's
   rate limits and the API's per-IP limits see** (it can dodge or shift
   those limits). Nothing else depends on that address: it is never used for
   authentication or authorisation.
3. For the remote script, set `CASPER_DEPLOY_PUBLIC_URL` to the same origin,
   keep the usual bind address and port settings, and redeploy.
4. At the TLS terminator, route the public host to Casper over HTTP (for the
   Docker overlay, `http://casper-nginx:80`). Preserve the public `Host`,
   forward `X-Forwarded-Proto: https`, and have the trusted proxy chain set or
   append the true client to `X-Forwarded-For`. Enable WebSocket upgrades on
   `/api/ws`. For a public game, allow unauthenticated access at the gateway
   so Casper can handle player sign-in itself.

## Develop and test

```sh
make test        # workspace tests, including WebSockets against throwaway Postgres
make lint        # cargo fmt --check and clippy -D warnings
make web-check   # typecheck, ESLint, Vitest, and production build
make e2e         # Playwright with two browser contexts, one an iPhone 13
```

Rebuild the running web container before `make e2e`. Runtime secrets are passed
via environment variables; [`.env.example`](../.env.example) lists placeholders.

### Migration 0004 (private rooms, kicks): deploy and rollback

`0004_private_rooms_kicks.sql` adds `rooms.is_private` and the `room_bans` table. It runs
with `SET LOCAL lock_timeout = '5s'`, so if a long transaction holds `rooms` it fails fast
(the API refuses to start; retry the deploy) instead of queueing behind it and blocking
every room query.

**Rolling back the API binary to a version before 0004 is not safe by itself.** The schema
stays (columns/tables are additive), but the old binary knows nothing about them: it lists
**private rooms** in the open-tables list, broadcasts them to the lobby, lets anyone with
the room id join them, and ignores `room_bans`, so **kicked players can rejoin**. Before
rolling back, close or delete the private lobby rooms:

```sql
DELETE FROM rooms WHERE is_private AND status = 'lobby';  -- cascades members and bans
-- running private games: wait for them to finish, or accept that they become visible/joinable
```

Roll the schema back only after the old binary is running and no private rooms remain:
`DROP TABLE room_bans; DROP INDEX rooms_public_status; ALTER TABLE rooms DROP COLUMN is_private;`
(the `_sqlx_migrations` row for version 4 must be deleted too, or the next deploy of the new
binary will skip re-creating them).

More docs: [Architecture](architecture.md) · [REST and WebSocket protocol](protocol.md) ·
[Game rules](rules.md).
