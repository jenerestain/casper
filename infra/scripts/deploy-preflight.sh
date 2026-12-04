#!/usr/bin/env bash
# Refuse an unsafe proxy-trust configuration before deploying.
#   deploy-preflight.sh <env-file> <public-origin>
# When the stack sits behind a reverse proxy (CASPER_PROXY_NETWORK set) or is served over https, nginx must
# trust ONLY that proxy to supply the client IP (X-Forwarded-For). The compose default (127.0.0.1/32)
# would then trust nobody, and every client would share the proxy's address (one rate-limit bucket).
set -euo pipefail
env_file=${1:?env file} origin=${2:?public origin}

# last assignment wins (compose semantics); strips optional export, quotes and trailing comments
get() {
  sed -nE "s/^[[:blank:]]*(export[[:blank:]]+)?$1[[:blank:]]*=[[:blank:]]*//p" "$env_file" | tail -n1 |
    sed -E 's/[[:blank:]]+#.*$//; s/^"(.*)"$/\1/; s/^'"'"'(.*)'"'"'$/\1/; s/[[:blank:]]+$//'
}

network=$(get CASPER_PROXY_NETWORK)
cidr=$(get CASPER_TRUSTED_PROXY_CIDR)
if [[ -n $network || $origin == https://* ]]; then
  if [[ -z $cidr || $cidr == 127.0.0.1/32 ]]; then
    {
      echo "Refusing to deploy: CASPER_TRUSTED_PROXY_CIDR is unset (or the 127.0.0.1/32 default) in $env_file,"
      echo "but this deployment is behind a proxy (CASPER_PROXY_NETWORK set or an https public URL)."
      echo "Set it to the proxy's pinned IP (/32) or to a dedicated proxy network's CIDR. See docs/development.md."
    } >&2
    exit 1
  fi
  if [[ $cidr == 0.0.0.0/0 || $cidr == ::/0 || $cidr == */0 ]]; then
    echo "Refusing to deploy: CASPER_TRUSTED_PROXY_CIDR=$cidr trusts every address." >&2
    exit 1
  fi
fi
echo "proxy trust: ok (${cidr:-default})"
