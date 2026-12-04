# Account settings, recovery and mail

## What users can change (`/settings`)

| Item | Where it lives | How |
|---|---|---|
| Profile picture (upload, 8 presets, remove) | app Postgres, `avatars` | `PUT/POST/DELETE /api/me/avatar*` (docs/protocol.md §8) |
| Display name | app Postgres, `profiles.display_name` | `PATCH /api/me` |
| Username, email | Kratos identity traits (login identifiers) | Kratos self-service **settings flow**, method `profile` |
| Password | Kratos credentials | settings flow, method `password` |

The page (`apps/web/src/features/account/`) loads a settings flow (`/.ory/self-service/settings/browser`, or the `?flow=` Kratos redirected to), renders the `profile` and `password` node groups as two forms and posts each one to `ui.action`. A successful change answers `200` with the flow in state `success`; the page then toasts, refreshes `/api/me` (this is also what syncs a new username/email into the app profile and broadcasts it to the rooms) and loads a fresh flow.

### Privileged session / re-authentication

Kratos only accepts email/username/password changes from a session younger than `privileged_session_max_age` (15 min, `infra/kratos/kratos.yml.tmpl`). Otherwise it answers `403 session_refresh_required`. The page then opens a "Confirm it's you" dialog → `/auth/login?refresh=true&return=/settings` (a login flow created with `refresh=true`, which only asks for the password) → back on `/settings` with a fresh session. Typed values are not kept across the round trip. A user who just logged in or just recovered their account is already privileged.

## Recovery ("forgot password")

`/auth/recovery`: email → `sent_email` state (code field + "Resend code") → correct code → Kratos creates a session and redirects (422 `redirect_browser_to`) to `/settings?flow=…` where the user sets a new password. The earlier QA bug was that the page started a *new* recovery flow after submitting the email instead of rendering the flow Kratos returned (`200`, state `sent_email`); `submitFlow` now returns that flow and the code step only posts the fields of the current step (re-posting the old `email` makes Kratos resend instead of checking the code). A wrong code answers `200` with the same state and an error message, which is shown.

## Mail (SMTP)

Kratos sends recovery codes and verification codes (registration, changed email) through the courier. Set `KRATOS_COURIER_SMTP_URI` in `.env` (see `.env.example`) to a real SMTP server, e.g. `smtps://USER:PASSWORD@smtp.example.com:465/`. `KRATOS_COURIER_FROM` sets the From address. **Without SMTP the stack starts normally with recovery, email verification and the Kratos `code` method switched off** (rendered into Kratos' config by `infra/kratos/entrypoint.sh`), and nginx puts `mailEnabled:false` into `/casper-config.js`, so the web app hides "Forgot it?" and the verification hint, and `/auth/recovery` / `/auth/verification` show an "Email is not set up" notice instead of starting a flow that waits for a mail that never arrives. Setting the URI turns all of it on (recreate `kratos` and `nginx`). The SMTP URI itself is never given to nginx or the browser, only the on/off flag. There is no mail service in `docker-compose.yml`.

### Testing recovery locally (no SMTP needed)

`infra/scripts/mail-catcher.sh up` starts a throwaway SMTP catcher (`infra/scripts/smtp-sink.mjs`, run in a `node:22-alpine` container outside compose, on the compose network), recreates Kratos and nginx with `KRATOS_COURIER_SMTP_URI` pointing at it (so recovery is enabled). It refuses to run when `.env` has an `https://` `CASPER_PUBLIC_URL`. Captured mail is JSON at `http://127.0.0.1:4437/mail` (`DELETE` clears it). `mail-catcher.sh down` removes it and restores the configured SMTP.

* `make e2e` does `up` → Playwright → `down`.
* Any later `docker compose up` that recreates Kratos puts the configured SMTP back: run `mail-catcher.sh up` again before the recovery test.
* The recovery e2e test skips itself with a message when the catcher is not reachable (`CASPER_MAIL_API` overrides the URL).

By hand: register, log out, open `/auth/recovery`, enter the email, `curl -s http://127.0.0.1:4437/mail | jq -r '.[-1].body'` for the 6-digit code.

## Avatar `?t=` token: anti-hotlinking, not access control

The `t=` value on avatar image URLs is **not a secret and not access control**. It is derived from the API key, which any visitor can read from `/casper-config.js`, and `GET /api/me` hands it to every signed-in client. It only stops other sites and casual scrapers from hot-linking avatar URLs without going through the app. Avatars are 64×64 pixelated pictures that players chose to show other players; do not store anything in them that should be private.

## Tests

* API: `apps/api/tests/account_flow.rs` (DB, run by `make test`): upload/processing/ETag/removal, type and size rejection, authorisation, broadcast, Kratos trait sync. Unit: `services::avatar_service` (crop, posterise, metadata stripped, limits, presets), `validators` (magic bytes).
* Web (vitest): `src/features/account/account.test.tsx` (flow submission outcomes, re-auth, recovery step handling, avatar picker, settings page), `design-system` Avatar.
* Playwright: `apps/web/e2e/account.spec.ts` (avatar visible to the other player live and in the game, rejection, password, email/username, taken username, re-auth, recovery via the catcher, screenshots).
