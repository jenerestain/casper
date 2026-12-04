#!/bin/sh
# Throwaway SMTP catcher OUTSIDE the compose stack, for recovery/verification tests.
#   infra/scripts/mail-catcher.sh up     start catcher + point Kratos' courier at it
#   infra/scripts/mail-catcher.sh down   remove catcher + restore Kratos' configured SMTP
# Mail is readable at http://127.0.0.1:4437/mail (JSON). Production/dev stacks never run this.
set -eu
cd "$(dirname "$0")/../.."
NAME=casper-mail-catcher
NET="${COMPOSE_PROJECT_NAME:-casper}_default"
case "${1:-}" in
  up)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker run -d --name "$NAME" --network "$NET" -p 127.0.0.1:4437:4437 \
      -v "$PWD/infra/scripts/smtp-sink.mjs:/sink.mjs:ro" node:22-alpine node /sink.mjs >/dev/null
    KRATOS_COURIER_SMTP_URI="smtp://$NAME:1025/?disable_starttls=true" docker compose up -d --wait kratos
    docker compose restart nginx >/dev/null   # nginx resolves upstreams at start; kratos got a new IP
    for _ in 1 2 3 4 5 6 7 8 9 10; do curl -fs http://127.0.0.1:4437/mail >/dev/null && break; sleep 1; done
    echo "mail catcher up: http://127.0.0.1:4437/mail"
    ;;
  down)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker compose up -d --wait kratos
    docker compose restart nginx >/dev/null
    ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
