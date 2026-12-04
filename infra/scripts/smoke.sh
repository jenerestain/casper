#!/bin/sh
# Smoke test of the running stack through nginx. Reads .env.
set -eu
cd "$(dirname "$0")/../.."
. ./.env
BASE="http://${CASPER_BIND_ADDR:-127.0.0.1}:${CASPER_HTTP_PORT:-8088}"
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
echo "health (no key, exempt):        $(code "$BASE/api/health")  (want 200)"
echo "GET /api/me without key:        $(code "$BASE/api/me")  (want 401)"
echo "GET /api/me wrong key:          $(code -H 'X-Api-Key: nope' "$BASE/api/me")  (want 401)"
echo "GET /api/me key, no session:    $(code -H "X-Api-Key: $CASPER_API_KEY" "$BASE/api/me")  (want 401 not_authenticated)"
echo "kratos registration flow init:  $(code -H 'Accept: application/json' "$BASE/.ory/self-service/registration/browser")  (want 200)"
echo "kratos login flow init:         $(code -H 'Accept: application/json' "$BASE/.ory/self-service/login/browser")  (want 200)"

# Full register -> whoami -> API round trip using Kratos' API (non-browser) flow.
U="smoke$(date +%s)"
FLOW=$(curl -s -H 'Accept: application/json' "$BASE/.ory/self-service/registration/api" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p' | head -1)
RESP=$(curl -s -H 'Content-Type: application/json' "$BASE/.ory/self-service/registration?flow=$FLOW" \
  -d "{\"method\":\"password\",\"password\":\"$(openssl rand -hex 12)Aa1\",\"traits\":{\"email\":\"$U@example.com\",\"username\":\"$U\"}}")
TOKEN=$(echo "$RESP" | sed -n 's/.*"session_token":"\([^"]*\)".*/\1/p')
[ -n "$TOKEN" ] || { echo "registration failed: $RESP"; exit 1; }
echo "registered $U; GET /api/me with key + session token:"
curl -s -w '\nHTTP %{http_code}\n' -H "X-Api-Key: $CASPER_API_KEY" -H "Authorization: Bearer $TOKEN" "$BASE/api/me"
