#!/bin/sh
# Emit nginx's trust list for proxies that appear ahead of the immediate peer.
set -eu

output=/etc/nginx/casper-proxy-chain.conf
: > "$output"
[ -n "${CASPER_TRUSTED_PROXY_CHAIN_CIDRS:-}" ] || exit 0

printf '%s\n' "$CASPER_TRUSTED_PROXY_CHAIN_CIDRS" | tr ',' '\n' |
    while IFS= read -r cidr; do
        case "$cidr" in
            ''|*[!0-9a-fA-F.:/]*|*/*/*|*/0*)
                echo 'Invalid CIDR in CASPER_TRUSTED_PROXY_CHAIN_CIDRS' >&2
                exit 1
                ;;
        esac
        case "$cidr" in
            */[1-9]|*/[1-9][0-9]|*/[1-9][0-9][0-9]) ;;
            *)
                echo 'Expected a CIDR in CASPER_TRUSTED_PROXY_CHAIN_CIDRS' >&2
                exit 1
                ;;
        esac
        printf 'set_real_ip_from %s;\n' "$cidr"
    done > "$output"
