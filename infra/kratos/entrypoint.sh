#!/bin/sh
# Render kratos.yml.tmpl -> /tmp/kratos.yml from environment, then exec kratos.
set -eu
for v in KRATOS_DSN CASPER_PUBLIC_URL KRATOS_PUBLIC_PORT KRATOS_ADMIN_PORT KRATOS_SECRET_COOKIE KRATOS_SECRET_CIPHER; do
  eval "val=\${$v:-}"
  [ -n "$val" ] || { echo "missing required env $v" >&2; exit 1; }
done
# SMTP is optional. Without it, recovery, verification and the code method are switched OFF (no flow that
# would wait for a mail that never arrives); the web app hides the matching UI via /casper-config.js.
if [ -n "${KRATOS_COURIER_SMTP_URI:-}" ]; then MAIL_ENABLED=true; else MAIL_ENABLED=false; fi
SMTP_URI="${KRATOS_COURIER_SMTP_URI:-smtp://127.0.0.1:1/?disable_starttls=true}"
COURIER_FROM="${KRATOS_COURIER_FROM:-no-reply@example.invalid}"
# escape sed replacement metacharacters (& and \) that can legitimately appear in a URI
SMTP_URI_ESC=$(printf '%s' "$SMTP_URI" | sed -e 's/[&\\|]/\\&/g')
FROM_ESC=$(printf '%s' "$COURIER_FROM" | sed -e 's/[&\\|]/\\&/g')
sed -e "s|\${KRATOS_DSN}|${KRATOS_DSN}|g" \
    -e "s|\${CASPER_PUBLIC_URL}|${CASPER_PUBLIC_URL%/}|g" \
    -e "s|\${KRATOS_PUBLIC_PORT}|${KRATOS_PUBLIC_PORT}|g" \
    -e "s|\${KRATOS_ADMIN_PORT}|${KRATOS_ADMIN_PORT}|g" \
    -e "s|\${KRATOS_SECRET_COOKIE}|${KRATOS_SECRET_COOKIE}|g" \
    -e "s|\${KRATOS_SECRET_CIPHER}|${KRATOS_SECRET_CIPHER}|g" \
    -e "s|\${KRATOS_COURIER_SMTP_URI}|${SMTP_URI_ESC}|g" \
    -e "s|\${KRATOS_COURIER_FROM}|${FROM_ESC}|g" \
    -e "s|\${KRATOS_MAIL_ENABLED}|${MAIL_ENABLED}|g" \
    /etc/config/kratos/kratos.yml.tmpl > /tmp/kratos.yml
exec kratos "$@" --config /tmp/kratos.yml
