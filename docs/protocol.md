# Casper API & WebSocket protocol (v1)

Authoritative contract between `apps/api` and the web client. Server code: `apps/api/src`.
All JSON is UTF-8. Timestamps are RFC 3339 UTC. Ids are UUID strings unless stated.

## 1. Transport, origin, authentication

| Concern | Rule |
|---|---|
| Origin | Everything is same-origin behind nginx: app `/`, API `/api`, Kratos `/.ory/`. |
| API key | Every `/api/*` request except `GET /api/health` needs the shared key: header `X-Api-Key: <key>`. The key is **never** accepted in a URL. `GET /api/ws` is the one exempt route (browsers can't set headers on `new WebSocket`): it is gated by a single-use ticket instead (§4). Missing/wrong → `401 invalid_api_key`. |
| Getting the key in the browser | nginx serves `/casper-config.js` (generated at container start from `CASPER_API_KEY`, never in the bundle): `window.__CASPER__ = { apiBase:'/api', wsPath:'/api/ws', kratosBase:'/.ory', apiKey:'…' }`. Load it with `<script src="/casper-config.js">` before the app. The key is therefore not a user secret (see architecture.md); the Kratos session is the real credential. |
| Session | Ory Kratos session cookie `ory_kratos_session` (set by `/.ory/…`, `SameSite=Lax`, sent automatically since same-origin). The API validates it with Kratos `/sessions/whoami` on every request. Non-browser clients may send `Authorization: Bearer <session_token>` instead. Missing → `401 not_authenticated`; expired/invalid → `401 session_invalid`; Kratos down → `503 auth_unavailable`. |
| fetch | `fetch(url, { credentials: 'same-origin', headers: { 'X-Api-Key': key, 'Content-Type': 'application/json' } })` |
| Profiles | An app profile is created lazily on the first authenticated request (`id` ≠ Kratos identity id). All ids in this API are **profile ids**. |

### Kratos (browser self-service flows)

Base `/.ory`. Identity traits: `{ email, username }` (username 3–24 chars `[A-Za-z0-9_]`). Both are valid login identifiers.

1. `GET /.ory/self-service/registration/browser` (or `login/browser`) → 303 to `/auth/registration?flow=<id>` (login: `/auth/login`).
2. SPA page loads `GET /.ory/self-service/registration/flows?id=<id>` (`Accept: application/json`) → flow JSON with `ui.action`, `ui.method`, `ui.nodes`; render inputs from `ui.nodes`, POST the form (including the `csrf_token` hidden node) to `ui.action`. A successful registration immediately creates a session (cookie) and redirects to `/`.
3. `GET /.ory/sessions/whoami` tells the client if it is logged in (401 otherwise).
4. Logout: `GET /.ory/self-service/logout/browser` → JSON `{logout_url}`; navigate to it.
5. Recovery/verification pages: `/auth/recovery|verification` (same flow pattern); account settings live at `/settings` (Kratos `settings.ui_url`; the old `/auth/settings` redirects there). Details of the settings and recovery flows: `docs/account.md`.

Non-browser clients can use the `…/api` flow variants and `Authorization: Bearer` (used by `infra/scripts/smoke.sh`).

## 2. Errors

HTTP errors and WS `error` payloads share one shape:

```json
{ "error": { "code": "room_full", "message": "The room is full", "details": { } } }
```

(on WS the payload is flat: `{ "reply_to": 12, "code": "...", "message": "...", "details": {} }`). `details` is optional.
Bodies that fail JSON parsing at the HTTP layer (malformed JSON/wrong content-type) are rejected by the framework with a plain-text 400/415/422 before reaching the app; always send valid `application/json`.

| code | HTTP | meaning / details |
|---|---|---|
| `invalid_api_key` | 401 | missing/wrong `X-Api-Key` |
| `invalid_ticket` | 401 | WS ticket missing, expired, reused, or not for this session |
| `too_many_tickets` | 429 | too many outstanding WS tickets for this identity |
| `not_authenticated` | 401 | no session cookie/token |
| `session_invalid` | 401 | Kratos rejected the session |
| `auth_unavailable` | 503 | Kratos unreachable |
| `kicked_from_room` | 403 | the host removed you from this room; joining it by code (or id, public rooms) and `room.resume` are refused for the room's lifetime |
| `target_not_member` | 404 | kick target is not in the room |
| `cannot_kick_self` | 400 | the host tried to kick themself (leave instead) |
| `validation_failed` | 422 | `details` = `{ field: ["msg", …] }` |
| `bad_status` | 400 | unknown `?status=` |
| `room_not_found` / `game_not_found` / `profile_not_found` | 404 | |
| `not_a_member` | 403 | caller is not in the room |
| `not_host` | 403 | only the host may start |
| `forfeited` | 403 | caller already left this game |
| `origin_not_allowed` | 403 | WS `Origin` not in `ALLOWED_ORIGINS` |
| `already_in_room` | 409 | caller is in another lobby/game; `details.room_id` |
| `room_full` | 409 | |
| `room_not_joinable` | 409 | game already started |
| `already_started` | 409 | start called twice |
| `not_enough_players` | 409 | need 2–4 members; `details.players` |
| `game_in_progress` | 409 | `leave` during a game → use resign |
| `game_over` | 409 | action after the game ended |
| `not_your_turn` | 409 | |
| `not_seated` | 409 | |
| `illegal_action` | 422 | rules rejected it; `details.reason` is the rules error tag (e.g. `cannot_afford`, `wrong_phase`, `not_your_turn`, `invalid_action: …`) |
| `not_in_room` (WS) | 409 | send `room.resume` first |
| `bad_envelope` / `unsupported_version` / `unknown_type` / `bad_payload` (WS) | 400 | malformed frame / `v` ≠ 1 / unknown `type` / payload doesn't match |
| `avatar_too_large` | 413 | upload over 2 MB (also when the body exceeds the route limit) |
| `avatar_unsupported_type` | 415 | not PNG/JPEG/WebP by magic bytes (GIF, SVG, HTML, … are refused whatever `Content-Type` says) |
| `avatar_unreadable` | 422 | right magic bytes but corrupt, or decoded dimensions > 4096 px |
| `invalid_avatar_token` | 401 | `GET /api/avatars/*` without the right `t` |
| `avatar_not_found` | 404 | no picture / unknown preset |
| `internal` | 500 | |

## 3. REST

All responses are JSON objects. 2xx bodies below; errors per §2. `{id}` is a room id.

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/health` | – | `200 {status:"ok"\|"degraded", db, version, protocol:1}` | no key/session needed |
| `GET /api/me` | – | `{ profile }` | creates profile on first call |
| `GET /api/me` also returns | – | `{ profile, avatar_token }` | `avatar_token`: read-only capability for `<img>` URLs, see §8 (same field on every `/api/me*` response) |
| `PATCH /api/me` | `{display_name}` (1–32 chars) | `{ profile, avatar_token }` | own profile only (no id in the path); broadcasts `room.updated` to the caller's rooms |
| `PUT /api/me/avatar` | raw image bytes (`Content-Type` image/png, image/jpeg or image/webp; ≤ 2 MB) | `{ profile, avatar_token }` | validated by magic bytes (the claimed type is ignored), decoded, centre-cropped, shrunk and posterised to a 64×64 pixel-art PNG, metadata dropped; stored in Postgres; images over 2048 px per side or needing >40 MiB to decode are refused (`422 avatar_unreadable`); at most 2 decodes run at once, others get `503 avatar_busy`; see §8 |
| `POST /api/me/avatar/preset` | `{preset: 1..8}` | `{ profile, avatar_token }` | generated pixel sprite as avatar |
| `DELETE /api/me/avatar` | – | `{ profile, avatar_token }` | back to initials (`avatar_v` 0) |
| `GET /api/avatars/{profile_id}?v=<avatar_v>&t=<avatar_token>` | – | `image/png` | **no `X-Api-Key`/cookie** (an `<img>` cannot send headers): authorised by `t`; `ETag`, `If-None-Match` → 304; `Cache-Control: private, max-age=31536000, immutable` when `v` is the current version, `no-cache` otherwise; 404 `avatar_not_found` without a picture |
| `GET /api/avatars/presets/{1..8}?t=<avatar_token>` | – | `image/png` | the preset sprites (for the picker) |
| `GET /api/rooms?status=lobby` | – | `{ rooms: RoomSummary[] }` | `status` ∈ lobby (default), playing, finished; newest first, max 100 |
| `POST /api/rooms` | `{name (1–40), max_players (2–4, default 4), private (bool, default false)}` | `201 {room: RoomDetail}` | caller becomes host + member; `409 already_in_room`. A **private** room is never returned by `GET /api/rooms`, never sent to `lobby.*` events, and gets a 10-character code (public: 6); its id is a random UUID v4 |
| `POST /api/rooms/join` | `{code}` (6 or 10 chars, case-insensitive) | `{room}` | the only way into a **private** room; `403 kicked_from_room` if the host removed you |
| `GET /api/rooms/{id}` | – | `{room}` | members only |
| `POST /api/rooms/{id}/join` | – | `{room}` | public rooms: idempotent if already a member; `403 kicked_from_room` if kicked. A **private** room cannot be joined by id (the id is not a secret): non-members get `404 room_not_found`. Invite links therefore carry the code: `/room?code=<code>` → `POST /rooms/join` |
| `DELETE /api/rooms/{id}/members/{user_id}` | – | `{room}` | **kick**: host only (`403 not_host`; `403 not_a_member` for outsiders), not yourself (`400 cannot_kick_self`), target must be a member (`404 target_not_member`), **waiting room only** (`409 game_in_progress`). Removes the member and bans them from this room. Broadcasts `room.updated`; the target's sockets get `room.kicked` and are closed with code **4003** |
| `POST /api/rooms/{id}/leave` | – | `{ok:true}` | lobby only (`409 game_in_progress` otherwise); last member leaving deletes the room; host leaving hands host to the earliest remaining member; no-op for finished rooms |
| `POST /api/rooms/{id}/start` | – | `{room}` | host only, 2–4 members; seats are assigned by join order (seat 0 moves first) |
| `POST /api/rooms/{id}/resign` | – | `{ok:true}` | forfeit the running game |
| `GET /api/rooms/{id}/game` | – | `{ game: GameState\|null }` | REST fallback of the WS `game.state` payload |
| `GET /api/rooms/{id}/chat?before=<chat_id>&limit=50` | – | `{ messages: ChatMessage[] }` | oldest→newest; limit 1–200; page back with `before=<smallest id>` |

Joining/leaving/starting via REST is the **only** way to change membership; WebSocket clients are notified through `room.updated` / `lobby.*` events.

### Types

```ts
type Profile = { id, username, display_name, avatar_v, avatar_preset, email?, created_at }  // email only on /api/me; avatar_v 0 = no picture; avatar_preset 1..8 when the picture is a preset, else 0
type RoomSummary = { id, name, host_id, host_name, max_players, player_count, status, created_at }  // public rooms only
type RoomDetail = {
  id, code, name, host_id, max_players, is_private,
  status: 'lobby'|'playing'|'finished'|'closed',
  game_id: string|null, created_at, updated_at,
  members: Member[]                                                       // ordered by seat, then join time
}
type Member = { user_id, username, display_name, avatar_v, seat: number|null, presence: 'present'|'away'|'forfeited', joined_at }
type ChatMessage = { id: number, room_id, user_id, username, display_name, avatar_v, body, client_msg_id: string|null, created_at }
```

`RoomDetail.members[].presence` is the *persisted* seat state (`present`, `away` = turns skipped, `forfeited`). Live connectivity is the WS `presence` event.

## 4. WebSocket `/api/ws`

**Ticket.** The API key must not appear in a URL (proxy/CDN logs), so the socket is opened with a single-use ticket:

1. `POST /api/ws/ticket` (headers `X-Api-Key`, session cookie; no body) → `200 {"ticket": "<64 hex>", "expires_in": 30}`. `401 invalid_api_key | not_authenticated | session_invalid`, `429 too_many_tickets` (more than 10 outstanding for one identity).
2. `GET /api/ws?ticket=<ticket>` with the session cookie, upgrade to WebSocket.

A ticket is 244 random bits, valid 30 s, bound to the Kratos identity and session id, and consumed by its first upgrade attempt (successful or not). The upgrade checks `Origin`, consumes the ticket, then re-validates the Kratos session from the upgrade request's cookie and requires it to match the binding. Tickets live in process memory (single API instance; a restart invalidates them and the client just fetches another; a multi-instance deployment would need a shared store). Clients fetch a **fresh ticket before every connect and reconnect**. `api_key` in the query string is ignored (→ `401 invalid_ticket`).

The HTTP handshake fails (JSON error, §2) with 401/403 when the ticket (`invalid_ticket`), session or `Origin` is bad — handle by re-authenticating, not by blind retrying. Text frames only (binary → `bad_envelope`). Max frame 64 KiB.

### 4.1 Envelope

```json
{ "v": 1, "type": "game.action", "seq": 17, "payload": { } }
```

* `v` — protocol version (must be 1 from the client; defaults to 1 if omitted).
* **Client → server `seq`**: a counter *you* choose (increment per message). The server echoes it as `payload.reply_to` in `ack` / `error` so you can correlate.
* **Server → client `seq`**: the room event counter. Every room-scoped broadcast (`presence`, `room.updated`, `game.state`, `chat.message`) increments it by exactly 1 for the room and is delivered with the same value to everyone. Connection-scoped messages (`welcome`, `pong`, `ack`, `error`, `lobby.*`, `room.left/closed`) carry `seq: 0`. `room.snapshot` carries the room's current `seq`.
* The counter lives in server memory: it restarts at 0 after a server restart. Therefore **a `room.snapshot` always replaces your stored `last_seq`**. A gap (`seq` > last+1 for a room event) means a missed message: send `room.resume` again.
* All server payloads are idempotent: apply `game.state` if `version >= current`, dedupe chat by `id`, `presence`/`room.updated` are last-write-wins.

### 4.2 Client → server messages

| type | payload | reply |
|---|---|---|
| `ping` | `{t?: any}` | `pong` |
| `lobby.subscribe` | – | `lobby.snapshot`, then live `lobby.room_upsert` / `lobby.room_removed` |
| `lobby.unsubscribe` | – | `ack` |
| `room.resume` | `{room_id, last_seq?: number, last_chat_id?: number}` | `room.snapshot` (or `error`). Attaches this socket to the room channel. Use it for the first attach **and** every reconnect. Must be a member (REST join first). A socket is attached to one room at a time; resuming another room detaches the previous. |
| `game.action` | `{action_id: uuid, action: <rules Action>}` | `ack {status:"applied"\|"duplicate", version}` or `error`; the resulting `game.state` is broadcast to everyone |
| `game.resign` | – | `ack` (+ `game.state` reason `forfeit`) |
| `chat.send` | `{client_msg_id?: uuid, body}` (1–500 chars, trimmed) | `ack {client_msg_id}`; broadcast `chat.message` to everyone incl. sender |

`game.action.action` is the casper-rules `Action` JSON (`{"type": "...", …}`):
`take_three_different {colors:[color…]}`, `take_two_same {color}`, `reserve_visible {card}`, `reserve_deck {tier}`, `purchase_visible {card}`, `purchase_reserved {card}`, `discard_tokens {tokens:{white,blue,green,red,black,gold}}`, `choose_noble {noble}`, `pass`. Colors: `white|blue|green|red|black`. See `crates/rules` for exact legality.

**Idempotency:** `action_id` must be a fresh UUID per *intended* action and **reused when retrying** the same action (timeout, reconnect). The server remembers every `action_id` per game: a retry returns `ack {status:"duplicate", version}` and changes nothing. Same for `client_msg_id` on chat (duplicate = silently ignored, still acked).

### 4.3 Server → client messages

| type | seq | payload |
|---|---|---|
| `welcome` | 0 | `{protocol:1, conn_id, user: Profile, heartbeat_ms, idle_timeout_ms, reconnect_grace_ms, abandon_after_ms, server_time}` — first message on every connection |
| `pong` | 0 | `{t, server_time}` |
| `ack` | 0 | `{reply_to, type?, …}` (see §4.2) |
| `error` | 0 | `{reply_to, code, message, details?}` (`reply_to` 0 when the frame couldn't be parsed) |
| `lobby.snapshot` | 0 | `{rooms: RoomSummary[]}` (lobby status only) |
| `lobby.room_upsert` | 0 | `{room: RoomSummary}` |
| `lobby.room_removed` | 0 | `{room_id}` (deleted, started or finished). Never sent for private rooms |
| `room.snapshot` | room seq | `{room: RoomDetail, game: GameState\|null, chat: ChatMessage[], presence: [{user_id, state}], resumed_from_seq, you: user_id}` |
| `room.updated` | room seq | `{room: RoomDetail}` (join/leave/host change/status change) |
| `room.left` | 0 | `{room_id}` — *you* are no longer a member; stop using the room |
| `room.kicked` | 0 | `{room_id, reason: "kicked_by_host"}` — *you* were kicked; the server then closes the socket with code **4003** and the client must not reconnect to that room (a `room.resume` gets `kicked_from_room`; a kicked user who was offline learns it the same way). `room.kicked` is connection-scoped (seq 0), not a room event |
| `room.closed` | 0 | `{room_id}` — room deleted |
| `presence` | room seq | `{user_id, state, grace_ms?}` |
| `game.state` | room seq | `GameState` (per recipient) |
| `chat.message` | room seq | `{message: ChatMessage}` |

`presence.state`: `connected` · `disconnected` (grace running, `grace_ms` = time before seat is marked away) · `away` (grace over; turns are skipped) · `forfeited`.
In `room.snapshot.presence` the `state` is derived: `connected` if a socket is attached, else `disconnected`/`away`/`forfeited`.

```ts
type GameState = {
  game_id, version: number,              // number of log entries; strictly increases
  status: 'playing'|'finished'|'abandoned',
  reason: 'started'|'action'|'auto_skip'|'timeout_skip'|'forfeit'|'snapshot',
  you_seat: number|null, turn_seat: number|null,   // turn_seat null when over; you_seat null = spectator view
  seats: string[],                       // user id per seat index
  view: PublicGameState,                 // casper-rules public_view for *you* (no deck order, no seed, others' hidden reserves redacted)
  events: object[],                      // casper-rules Events produced by this transition, redacted for you
  actor_seat: number|null, action_id: string|null,
  winners: string[]|null                 // user ids once over (several = shared win)
}
```

Every `game.state` carries the *whole* view, so a client never needs to replay events; use `events` only for animation.

### 4.4 Heartbeat

* Server sends a WebSocket protocol **ping** frame every `heartbeat_ms` (15 s); browsers answer automatically.
* The server closes a socket after `idle_timeout_ms` (45 s) with no inbound frame (pongs count).
* Clients should additionally send app-level `ping` every ~20 s and treat a missing `pong` within ~10 s as a dead connection (browsers do not surface protocol pings) → close and reconnect.

### 4.5 Reconnect sequence (client)

State to keep per room: `last_seq`, `last_chat_id` (highest chat `id` seen), unacked actions `{action_id, action}`.

1. Socket closed/errored/heartbeat lost → show "reconnecting"; retry with exponential backoff + jitter (0.5 s → 10 s cap). On handshake `401` stop and re-login; on `403 origin_not_allowed` stop.
2. New socket → expect `welcome`.
3. Send `room.resume {room_id, last_seq, last_chat_id}`.
4. Receive `room.snapshot`: **replace** room/game/presence state, append `chat` (deduped by id; contains everything after `last_chat_id`, or the latest 50 if omitted), set `last_seq = envelope.seq`.
5. Re-send every unacked action with its **original** `action_id` (duplicate-safe). Drop it from the queue on `ack` (either status) or on a terminal `error` (`not_your_turn`, `illegal_action`, `game_over`).
6. Resume normal operation; if later a room event arrives with `seq != last_seq + 1`, run steps 3–4 again.
7. Also re-send `lobby.subscribe` if the lobby view was open.

Server side: on socket close the server broadcasts `presence disconnected` (with `grace_ms`) but keeps the seat. Within the grace period a resume restores everything with no visible effect on the game. See §5 for what happens afterwards.

## 5. Disconnect policy (stall prevention)

Timers (env `RECONNECT_GRACE_SECS`=180, `ABANDON_AFTER_SECS`=900, measured from the disconnect; optional `TURN_TIMEOUT_SECS`, default 0 = off):

| Phase | Lobby | Game in progress |
|---|---|---|
| 0 – `grace_ms` | seat kept | seat kept, game waits for them |
| after grace | member removed from the room (host passes on) | seat `away`: whenever it is their turn the turn is **skipped** (`casper_rules::skip_turn`): the turn ends and tokens/cards are **not** changed, except that a pending discard returns the excess (colors first, gold last) and a pending noble choice takes the first noble. `game.state.reason = "auto_skip"`, event `skipped` |
| after abandon | – | seat `forfeited` (`casper_rules::forfeit`): its tokens go back to the bank, its reserved cards are **removed from the game** (face-down ones are never revealed), purchased cards/nobles stay on the table for display. The seat is skipped in the turn order for the rest of the game and can never win; a final round still completes among the remaining seats. One seat left ⇒ the game ends at once and they win (`status finished`); none left ⇒ `abandoned`. `reason = "forfeit"`, event `forfeited` |

A skip is not a pass: it does not count towards the "everybody passed" stalemate.
`TURN_TIMEOUT_SECS` > 0 also skips a **connected but idle** seat that has not moved that many seconds after its turn began (same skip; `reason = "timeout_skip"`), so nobody can hold the table hostage. The timer is armed per game version and re-armed after a server restart.

Reconnecting (any socket attached via `room.resume`) while `away` makes the seat `present` again immediately; `forfeited` is final. A forfeited player may join or create another room. Server restart: every member of every open room is treated as freshly disconnected (timers restart), game state is restored from Postgres.

## 6. Limits and connection drops

* **Rate limits** (per connection): 5 messages/s sustained (burst 10); `chat.send` 1/s sustained (burst 5). Exceeding either closes the socket with code **1008**. nginx allows 20 concurrent `/api/ws` connections per client IP (extra upgrades get HTTP 429). Treat 1008 like any drop, but back off (do not hammer).
* **Slow consumer**: each socket has a bounded outbound queue (256 messages); if the client cannot drain it the server closes with **1013**.
* **Resync**: if the server's internal event bus ever overflows it closes *all* sockets with **1012**; reconnect + `room.resume` rebuilds everything from a snapshot (the normal reconnect path, §4.5).
* **Session check**: every `room.resume` re-validates the Kratos session; a revoked/expired session gets `error {code: "session_invalid"}` and the socket is closed with **1008** (re-login).

## 7. Wire notes

* `game.state.view.config` is `{player_count, target_score}` only. The shuffle `seed` (which reproduces the deck order) is never sent.
* `view.players[].reserved[]` = `{tier, card: Card|null}` (`null` = hidden from you).
* **Not changed (planned):** when a deck runs out and a face-up card is taken, `view.board[tier]` currently shrinks and later cards shift left. Keeping empty slots in place would mean `board` entries become `Card|null`; that needs a coordinated frontend change and is deferred.

## 8. Profile pictures and account changes

* **Storage.** One processed 64×64 PNG per profile in the app Postgres (`avatars.png bytea`, ~1–3 KB; migration `0002_avatars.sql`). The original upload is never stored. `profiles.avatar_v` is the picture's version (0 = none, otherwise a value from a global sequence, so every change gets a new, never-reused number); it travels in `Profile`, `Member` and `ChatMessage`, so a client builds the URL from data it already has. Clients show initials when `avatar_v` is 0 or the image fails to load.
* **Why `?t=` and not `X-Api-Key`.** Browsers cannot attach headers to `<img>`. Instead of putting the shared API key in image URLs, `GET /api/me*` returns `avatar_token = hex(sha256("casper-avatar-v1:" + API_KEY))[..32]`: a read-only capability that only opens `GET /api/avatars/*` (it is not the API key and is useless for anything else). Rotating `API_KEY` rotates the token. Treat it like the key: same-origin, not logged (nginx logs `$uri` only, the API logs paths only). Image URLs are `…/api/avatars/{id}?v={avatar_v}&t={token}`; `v` is a cache-buster, so a changed picture is a new URL and the old one stays cached harmlessly.
* **Authorisation.** Every mutation (`PATCH /api/me`, `PUT|DELETE /api/me/avatar`, `POST /api/me/avatar/preset`) acts on the authenticated caller only; there is no endpoint that takes another user's id. `/api/avatars/{id}` has no write methods (405). Username and email are not changed through this API at all: they are Kratos traits (see `docs/account.md`); the API mirrors them into `profiles` on the first request after a change.
* **Live updates.** Any profile change (display name, avatar, or a Kratos username/email change noticed on the next request) publishes an internal `ProfileChanged` event; for each open room (lobby/playing/finished) of that user the dispatcher re-broadcasts `room.updated` with the fresh `members[]`, so other players see the new name/picture without reloading. Clients resolve chat/strip avatars from `room.members` (the `avatar_v` on old chat messages is only a fallback).
* **Display name vs username.** `display_name` is what the game shows. It starts equal to the username; while it still equals the username it follows username changes, once the player picks their own it is kept.
* **Limits.** nginx accepts up to 2.5 MB on exactly `/api/me/avatar` (128 KB everywhere else) and rate-limits it; the API caps the body at 2 MB + 64 KB and answers JSON errors (§2). Uploads are decoded off the async workers with allocation and dimension limits.
