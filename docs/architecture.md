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
kratos ──► mailslurper    (optional profile `mail`)
```

Only nginx publishes a port; bind it to a Tailscale address later by setting `CASPER_BIND_ADDR`.

## Decisions

* **API key.** Every `/api` call (except `/api/health`) needs `X-Api-Key`; the middleware compares in constant time. nginx does **not** inject it (otherwise the check would be meaningless through nginx). The browser app reads it at runtime from `/casper-config.js`, which nginx renders from `CASPER_API_KEY` at container start: nothing is baked into a bundle or committed, and rotating = restart nginx+api. Honest limit: anything the browser can use, a visitor can read, so the key is a gate against drive-by/automated traffic and direct container access, not user authentication — the Kratos session is. WebSockets cannot set headers, so `/api/ws` also accepts `?api_key=`; nginx logs `$uri` only, so it does not reach access logs.
* **Auth.** Kratos self-service browser flows, password method, identifiers email **or** username. Cookie is `SameSite=Lax`, host-only, served same-origin via `/.ory/`. The API never stores credentials; it validates each request/upgrade through `/sessions/whoami` and lazily creates a `profiles` row keyed by `kratos_identity_id`.
* **Kratos config.** `infra/kratos/kratos.yml.tmpl` has `${PLACEHOLDER}`s rendered by `entrypoint.sh` (sed) from env at start into `/tmp`; secrets/DSN only ever live in env (`.env`, git-ignored).
* **Game state as JSON.** The API treats rules state as opaque JSON behind `services/engine.rs::GameEngine` (real impl: `RulesEngine` over `crates/rules`; `StubEngine` = test double). Snapshot (`games.state`) + append-only `game_actions` are written in the same transaction under a row lock, so a restart loses nothing and replays are possible.
* **Eventing.** Services publish `AppEvent`s *after commit*; one dispatcher task turns them into WS messages ⇒ clients see commit order, REST and WS mutations share one path.
* **Disconnect policy.** See `docs/protocol.md` §5 (grace → away/auto-play → forfeit).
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
| `services/` | business logic (`room_service`, `game_service`, `chat_service`, `profile_service`, `auth_service`, `engine` adapter) | services |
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
docker-compose.yml         full stack; docker-compose.dev.yml = dev extras (mailslurper UI)
docs/                      protocol.md (client contract), architecture.md
```

## Testing

* Unit tests live next to the code (`config`, `validators`, `exceptions`, `services::engine`, `ws::{protocol,hub}`, `middleware`).
* `apps/api/tests/ws_flow.rs`: boots the real app against Postgres with a mock Kratos `/sessions/whoami`; covers REST guards, two clients playing, idempotent retries, chat, disconnect → resume with missed chat, restart restore, auto-play and forfeit of an absent player.
* `make test` starts a throwaway Postgres container and runs `cargo test --workspace`; without `TEST_DATABASE_URL` the DB tests print `SKIPPED` and pass.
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
