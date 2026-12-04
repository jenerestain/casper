#!/usr/bin/env bash
# Toggle maintenance mode without restarting nginx: every proxied route answers 503 + the maintenance page
# (JSON for /api); /healthz and /_edge/* stay up. Usage: infra/scripts/maintenance.sh on|off|status
set -euo pipefail
dir="$(cd "$(dirname "$0")/../maintenance" && pwd)"
flag="$dir/on"
case "${1:-status}" in
  on)  : > "$flag"; echo "maintenance: ON" ;;
  off) rm -f "$flag"; echo "maintenance: OFF" ;;
  status) [ -e "$flag" ] && echo "maintenance: ON" || echo "maintenance: OFF" ;;
  *) echo "usage: $0 on|off|status" >&2; exit 2 ;;
esac
