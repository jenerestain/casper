#!/bin/sh
# Render kratos.yml.tmpl -> /tmp/kratos.yml from environment, then exec kratos.
set -eu
for v in KRATOS_DSN CASPER_PUBLIC_URL KRATOS_PUBLIC_PORT KRATOS_ADMIN_PORT KRATOS_SECRET_COOKIE KRATOS_SECRET_CIPHER KRATOS_SMTP_URI; do
  eval "val=\${$v:-}"
  [ -n "$val" ] || { echo "missing required env $v" >&2; exit 1; }
done
sed -e "s|\${KRATOS_DSN}|${KRATOS_DSN}|g" \
    -e "s|\${CASPER_PUBLIC_URL}|${CASPER_PUBLIC_URL%/}|g" \
    -e "s|\${KRATOS_PUBLIC_PORT}|${KRATOS_PUBLIC_PORT}|g" \
    -e "s|\${KRATOS_ADMIN_PORT}|${KRATOS_ADMIN_PORT}|g" \
    -e "s|\${KRATOS_SECRET_COOKIE}|${KRATOS_SECRET_COOKIE}|g" \
    -e "s|\${KRATOS_SECRET_CIPHER}|${KRATOS_SECRET_CIPHER}|g" \
    -e "s|\${KRATOS_SMTP_URI}|${KRATOS_SMTP_URI}|g" \
    /etc/config/kratos/kratos.yml.tmpl > /tmp/kratos.yml
exec kratos "$@" --config /tmp/kratos.yml
