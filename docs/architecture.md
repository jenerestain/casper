# Architecture

## Runtime topology

```
browser ──► nginx (only published port: ${CASPER_BIND_ADDR}:${CASPER_HTTP_PORT})
              ├─ /            → web      (static Astro build served by nginx; React islands + Three.js)
              ├─ /casper-config.js        (runtime config incl. API key, from env)
              ├─ /.ory/       → kratos:4433 (public API; same origin ⇒ first-party cookies)
              └─ /api/        → api:3000   (Axum; WS at /api/ws)
api ──► postgres-app   (users/profiles, rooms, games, action log, chat)
api ──► kratos /sessions/whoami (forward the caller's cookie / bearer token)
kratos ──► postgres-auth  (identities, sessions; separate instance & volume)
kratos ──► external SMTP (optional, KRATOS_COURIER_SMTP_URI; unset = mails are queued, never delivered)
```

Only nginx publishes a port; bind it to a Tailscale address later by setting `CASPER_BIND_ADDR`.

## Decisions

* **API key.** Every `/api` call (except `/api/health`) needs `X-Api-Key`; the middleware compares in constant time. nginx does **not** inject it (otherwise the check would be meaningless through nginx). The browser app reads it at runtime from `/casper-config.js`, which nginx renders from `CASPER_API_KEY` at container start: nothing is baked into a bundle or committed, and rotating = restart nginx+api. Honest limit: anything the browser can use, a visitor can read, so the key is a gate against drive-by/automated traffic and direct container access, not user authentication — the Kratos session is. **The key is never put in a URL.** WebSockets cannot set headers, so the client first `POST`s `/api/ws/ticket` (key header + Kratos session) and opens `/api/ws?ticket=<t>`: a 30 s, single-use, identity/session-bound random ticket held in API memory (one instance; a shared store would be needed to scale out). `/api/ws` itself is exempt from the key check and is gated by the ticket + Origin + a fresh Kratos `whoami` on the upgrade. nginx access logs record `$uri` only (no query), so even the ticket stays out of them; the nginx *error* log may include the request line on upstream errors, which is harmless because the ticket is single-use and short-lived.
* **Auth.** Kratos self-service browser flows, password method, identifiers email **or** username. Cookie is `SameSite=Lax`, host-only, served same-origin via `/.ory/`. The API never stores credentials; it validates each request/upgrade through `/sessions/whoami` and lazily creates a `profiles` row keyed by `kratos_identity_id`.
* **Kratos config.** `infra/kratos/kratos.yml.tmpl` has `${PLACEHOLDER}`s rendered by `entrypoint.sh` (sed) from env at start into `/tmp`; secrets/DSN only ever live in env (`.env`, git-ignored).
* **Game state as JSON.** The API treats rules state as opaque JSON behind `services/engine.rs::GameEngine` (real impl: `RulesEngine` over `crates/rules`; `StubEngine` = test double). Snapshot (`games.state`) + append-only `game_actions` are written in the same transaction under a row lock, so a restart loses nothing and replays are possible. Concurrent actions of one seat serialise on that row lock: exactly one applies.
* **Eventing.** Services publish `AppEvent`s *after commit*; one dispatcher task turns them into WS messages (per-publisher FIFO; concurrent transactions may publish in either order, so payloads carry `version` and clients keep the newest). REST and WS mutations share one path. If the bus ever lags, the dispatcher closes every socket (1012) so clients resync from a snapshot.
* **Disconnect policy.** See `docs/protocol.md` §5 (grace 180 s → away: turns skipped by `rules::skip_turn` → forfeit after 900 s via `rules::forfeit`; optional `TURN_TIMEOUT_SECS` skip for idle connected players).
* **Abuse limits.** Per-socket token buckets (5 msg/s burst 10; chat 1/s burst 5 → close 1008), bounded outbox (256, full ⇒ close 1013), nginx `limit_conn` 20 per IP on `/api/ws`. `room.resume` re-checks the Kratos session. Request logs record the path only (the WS `?ticket=` never reaches logs). One active room per user is enforced under a per-user advisory lock.
* **Security headers.** nginx sets CSP (`default-src 'self'`, `connect-src 'self'`, `frame-ancestors 'none'`, …) + nosniff/Referrer-Policy/X-Frame-Options on every response including `/casper-config.js`. `script-src` additionally allows `'unsafe-inline'` because the Astro build emits two inline island-bootstrap scripts.
* **Accounts and avatars.** Username/email/password are Kratos traits changed through its settings flow (privileged-session re-login handled by the page); the app profile mirrors the traits on the next authenticated request and re-broadcasts `room.updated`. Profile pictures are server-processed 64×64 PNGs stored as `bytea` in the app Postgres (small, transactional with the profile, no extra volume to back up), versioned (`avatar_v`) and served with ETag/immutable caching under a read-only capability token because `<img>` cannot send the API key. Details: `docs/protocol.md` §8, `docs/account.md`.
* **Hidden information.** The shuffle seed lives only in the stored game state; `public_view` exposes `PublicConfig` (no seed, no deck order); spectators (`you_seat: null`) get the view with no private information.
* **No in-memory game cache.** Every action reloads the row; simple and restart-safe, fine for 2–4 player turn-based games.

## Folder structure (`apps/api/src`, AdonisJS-style)

| Path | Role | AdonisJS analogue |
|---|---|---|
| `main.rs` | process entry, tracing, `healthcheck` subcommand | `server.ts` |
| `app.rs` | bootstrap: `AppState` (service container), migrations, background tasks | providers / `bin/server` |
| `config/` | typed env config (`Config::from_env`) | `config/*.ts` |
| `routes/` | the route table | `start/routes.ts` |
| `middleware/` | `api_key` (global guard), `auth` (`AuthUser` extractor) | middleware |
| `controllers/` | thin HTTP handlers: extract → validate → service → JSON | controllers |
| `validators/` | pure input validation → normalised values / `validation_failed` | validators |
| `services/` | business logic (`room_service`, `game_service`, `chat_service`, `profile_service`, `avatar_service`, `auth_service`, `engine` adapter) | services |
| `repositories/` | all SQL (`&mut PgConnection` fns, transaction-friendly) | models/query layer |
| `models/` | row/DTO structs | models |
| `exceptions/` | `AppError` → HTTP/WS error body | exception handler |
| `events/` | in-process event bus + event types | events |
| `ws/` | `protocol` (wire types), `hub` (rooms/channels), `session` (per-socket loop + handlers), `dispatcher`, `presence` (grace timers) | — |
| `migrations/` (`apps/api/migrations`) | sqlx migrations, run at startup (`sqlx::migrate!`) | `database/migrations` |
| `tests/` | integration tests (`ws_flow.rs`) | `tests/functional` |

Rules: controllers and WS handlers contain no business rules; services never build HTTP responses; SQL only in repositories; every user input passes a validator.

## Repository layout

```
Cargo.toml                 workspace (crates/*, apps/api)
crates/rules               game rules engine (separate owner)
apps/api                   Axum API (+ Dockerfile, migrations, tests)
apps/web                   Astro + React islands + Tailwind v4 + Three.js frontend (+ Dockerfile, vitest, Playwright e2e)
infra/nginx|kratos|postgres|scripts
docker-compose.yml         full stack (no mail service; see docs/account.md for SMTP and the throwaway test catcher)
docs/                      protocol.md (client contract), architecture.md
```

## Testing

* Unit tests live next to the code (`config`, `validators`, `exceptions`, `services::engine`, `ws::{protocol,hub}`, `middleware`).
* `apps/api/tests/ws_flow.rs`: boots the real app against Postgres with a mock Kratos `/sessions/whoami`; covers REST guards, two clients playing, idempotent retries, chat, disconnect → resume with missed chat, restart restore, skip and forfeit of an absent player, turn timeout, non-member access (403), blind-reserve redaction, concurrent actions, chat validation, rate limiting, session revocation and one-room-per-user races.
* `make test` starts a throwaway Postgres container and runs `cargo test --workspace -- --include-ignored`. The DB tests are `#[ignore]`d, so a plain `cargo test` never reports a green run that exercised nothing; run directly without `TEST_DATABASE_URL` they fail loudly.
* `apps/api/tests/account_flow.rs` (same harness idea, mock Kratos with editable traits): avatars, authorisation, broadcast, trait sync.
* `make smoke` curls the running compose stack through nginx.

## Web app (`apps/web`)

* **Build/serve.** `apps/web/Dockerfile` is multi-stage: `node:22-alpine` runs `astro build` (static output), the result is copied into `nginx:alpine`
  which serves it on `$CASPER_WEB_PORT` (config: `apps/web/nginx/default.conf.template`, hashed `/_astro/*` cached immutably, HTML `no-cache`). The public
  nginx (`infra/nginx`) still routes `/` → web, `/api` → API, `/.ory` → Kratos and renders `/casper-config.js` (API key) at start — nothing secret is in the image.
* **Pages** (all prerendered shells hydrated as `client:only="react"` islands): `/`, `/auth/{login,registration,recovery,verification,settings,error}`
  (Kratos JSON browser flows rendered from `ui.nodes`; Kratos `ui_url`s already pointed at these paths), `/lobby`, `/room?id=…`, `/design-system`.
* **Networking.** `src/lib/api.ts` (typed REST), `src/lib/socket.ts` (`CasperSocket`: backoff+jitter, `room.resume` with `last_seq`/`last_chat_id`, gap detection,
  app-level ping/pong, online/offline + visibility handling, idempotent action/chat retries), `src/lib/store.ts` (pure reducer + tiny store),
  `src/lib/connection.ts` (glue). The room id is remembered in `localStorage` (`casper:room`) so a reload or `/lobby` visit returns to the table.
* **Design system** — see `apps/web/DESIGN_SYSTEM.md`. **3D table** — `apps/web/src/three/` (procedural 8-bit textures, low-poly meshes, snapped stepped animation).
* **Tests.** `npm test` (vitest: socket/backoff, reducer, hints, layout, design-system components), `npm run e2e` (Playwright against the running compose stack).
