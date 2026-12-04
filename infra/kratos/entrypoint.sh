#!/bin/sh
# Render kratos.yml.tmpl -> /tmp/kratos.yml from environment, then exec kratos.
set -eu
for v in KRATOS_DSN CASPER_PUBLIC_URL KRATOS_PUBLIC_PORT KRATOS_ADMIN_PORT KRATOS_SECRET_COOKIE KRATOS_SECRET_CIPHER; do
  eval "val=\${$v:-}"
  [ -n "$val" ] || { echo "missing required env $v" >&2; exit 1; }
done
# SMTP is optional: without it Kratos still starts (flows work, mails are queued and never delivered).
SMTP_URI="${KRATOS_COURIER_SMTP_URI:-smtp://127.0.0.1:1/?disable_starttls=true}"
# escape sed replacement metacharacters (& and \) that can legitimately appear in a URI
SMTP_URI_ESC=$(printf '%s' "$SMTP_URI" | sed -e 's/[&\\|]/\\&/g')
sed -e "s|\${KRATOS_DSN}|${KRATOS_DSN}|g" \
    -e "s|\${CASPER_PUBLIC_URL}|${CASPER_PUBLIC_URL%/}|g" \
    -e "s|\${KRATOS_PUBLIC_PORT}|${KRATOS_PUBLIC_PORT}|g" \
    -e "s|\${KRATOS_ADMIN_PORT}|${KRATOS_ADMIN_PORT}|g" \
    -e "s|\${KRATOS_SECRET_COOKIE}|${KRATOS_SECRET_COOKIE}|g" \
    -e "s|\${KRATOS_SECRET_CIPHER}|${KRATOS_SECRET_CIPHER}|g" \
    -e "s|\${KRATOS_COURIER_SMTP_URI}|${SMTP_URI_ESC}|g" \
    /etc/config/kratos/kratos.yml.tmpl > /tmp/kratos.yml
exec kratos "$@" --config /tmp/kratos.yml
