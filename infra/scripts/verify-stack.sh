#!/usr/bin/env bash
# Post-deploy check THROUGH nginx (catches nginx pointing at stale upstream addresses).
#   verify-stack.sh <base-url>        e.g. http://127.0.0.1:8088
# - GET  /api/health      -> 200
# - POST /api/ws/ticket   -> 401 without a key/session (proves nginx reaches the API on that route)
# - GET  /                -> 200 (web upstream)
# - GET  /.ory/health/ready -> 200 (kratos upstream)
set -euo pipefail
base=${1:?base url}
base=${base%/}
command -v curl >/dev/null || { echo "verify-stack: curl is required" >&2; exit 1; }

check() { # description expected-status method path
  local want=$2 got=000 i
  for i in $(seq 1 15); do
    got=$(curl -s -o /dev/null -m 5 -w '%{http_code}' -X "$3" "$base$4" || true)
    [[ $got == "$want" ]] && { echo "ok   $3 $4 -> $got ($1)"; return 0; }
    sleep 2
  done
  echo "FAIL $3 $4 -> $got, expected $want ($1) via $base" >&2
  return 1
}

fail=0
check "api via nginx" 200 GET /api/health || fail=1
check "ws ticket route, no key" 401 POST /api/ws/ticket || fail=1
check "web via nginx" 200 GET / || fail=1
check "kratos via nginx" 200 GET /.ory/health/ready || fail=1
exit $fail
