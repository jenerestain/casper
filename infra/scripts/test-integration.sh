#!/bin/sh
# Run the whole workspace test-suite incl. the WebSocket flow against a throwaway Postgres.
set -eu
cd "$(dirname "$0")/../.."
# unique container + port per run so two concurrent `make test` runs (e.g. two sessions) never remove each other's database
PORT="${TEST_PG_PORT:-$((54000 + $$ % 900))}"
NAME="casper-test-pg-$$"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=testpw -p "127.0.0.1:$PORT:5432" postgres:17-alpine >/dev/null
trap 'docker stop "$NAME" >/dev/null 2>&1 || true' EXIT
until docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
sleep 2
mkdir -p target/tmp
TMPDIR="$PWD/target/tmp" TEST_DATABASE_URL="postgres://postgres:testpw@127.0.0.1:$PORT/postgres" cargo test --workspace "$@" -- --include-ignored
