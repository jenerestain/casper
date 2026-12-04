#!/usr/bin/env bash
# Deploy a committed Casper snapshot over SSH, keeping configuration and data on the server.
set -euo pipefail

host=${CASPER_DEPLOY_HOST:?Set CASPER_DEPLOY_HOST to the SSH destination.}
path=${CASPER_DEPLOY_PATH:?Set CASPER_DEPLOY_PATH to the remote installation directory.}
bind=${CASPER_DEPLOY_BIND_ADDR:?Set CASPER_DEPLOY_BIND_ADDR to the remote IPv4 address.}
port=${CASPER_DEPLOY_PORT:?Set CASPER_DEPLOY_PORT to an available TCP port.}

if [[ $path != /* || $path == / || ! $port =~ ^[1-9][0-9]{0,4}$ ]] || (( port > 65535 )); then
  echo "Set an absolute CASPER_DEPLOY_PATH and a valid CASPER_DEPLOY_PORT." >&2
  exit 1
fi
octet='(0|[1-9][0-9]{0,2})'
if [[ ! $bind =~ ^$octet\.$octet\.$octet\.$octet$ ]] ||
   (( BASH_REMATCH[1] > 255 || BASH_REMATCH[2] > 255 ||
      BASH_REMATCH[3] > 255 || BASH_REMATCH[4] > 255 )) ||
   [[ $bind == 0.0.0.0 ]]; then
  echo "Set CASPER_DEPLOY_BIND_ADDR to a specific IPv4 address." >&2
  exit 1
fi

origin=http://$bind:$port
if [[ -n ${CASPER_DEPLOY_PUBLIC_URL:-} ]]; then
  if [[ ! $CASPER_DEPLOY_PUBLIC_URL =~ ^https://[[:alnum:].-]+(:[1-9][0-9]{0,4})?$ ]]; then
    echo "Set CASPER_DEPLOY_PUBLIC_URL to an HTTPS origin without a path or trailing slash." >&2
    exit 1
  fi
  origin=$CASPER_DEPLOY_PUBLIC_URL
fi

cd "$(dirname "$0")/../.."
revision=$(git rev-parse HEAD)
remote_script=$(cat <<'REMOTE'
set -euo pipefail
path=$1
port=$2
revision=$3
bind=$4
origin=$5
docker compose version
dev_flag=--dev
if [[ $origin == https://* ]]; then
  dev_flag=
fi

mkdir -p "$path/releases"
cd "$path"
exec 9>.deploy.lock
flock 9

release=$PWD/releases/$revision
stage=$(mktemp -d "$PWD/releases/.incoming.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
umask 022
tar --no-same-owner -xf - -C "$stage"

if [[ ! -e .env ]]; then
  listeners=$(ss -H -ltn "sport = :$port")
  if [[ -n $listeners ]]; then
    echo "TCP port $port is already in use." >&2
    exit 1
  fi
  (
    umask 077
    "$stage/infra/scripts/init-env.sh"
    sed -i -e "s|^CASPER_BIND_ADDR=.*|CASPER_BIND_ADDR=$bind|" \
           -e "s|^CASPER_HTTP_PORT=.*|CASPER_HTTP_PORT=$port|" \
           -e "s|^CASPER_PUBLIC_URL=.*|CASPER_PUBLIC_URL=$origin|" \
           -e "s|^KRATOS_DEV_FLAG=.*|KRATOS_DEV_FLAG=$dev_flag|" "$stage/.env"
    mv -- "$stage/.env" .env
  )
fi

for setting in "CASPER_BIND_ADDR=$bind" "CASPER_HTTP_PORT=$port" "CASPER_PUBLIC_URL=$origin"; do
  if ! grep -Fxq -- "$setting" .env; then
    echo "Update $PWD/.env to match $setting before deploying." >&2
    exit 1
  fi
  export "$setting"
done
if [[ $dev_flag == --dev ]]; then
  if ! grep -Fxq 'KRATOS_DEV_FLAG=--dev' .env; then
    echo "Set KRATOS_DEV_FLAG=--dev in $PWD/.env for HTTP deployment." >&2
    exit 1
  fi
elif grep -Eq '^[[:blank:]]*(export[[:blank:]]+)?KRATOS_DEV_FLAG[[:blank:]]*=[[:blank:]]*[^[:blank:]#]' .env; then
  echo "Remove KRATOS_DEV_FLAG from $PWD/.env (or leave it empty) for HTTPS deployment." >&2
  exit 1
fi
export KRATOS_DEV_FLAG=$dev_flag

# Behind a proxy / over https the client IP comes from X-Forwarded-For: refuse unless the trusted proxy is pinned.
"$stage/infra/scripts/deploy-preflight.sh" .env "$origin"

if [[ ! -d $release ]]; then
  mv -- "$stage" "$release"
fi

compose=(docker compose --project-name casper --env-file "$PWD/.env" -f "$release/docker-compose.yml")
if grep -Eq '^[[:blank:]]*(export[[:blank:]]+)?CASPER_PROXY_NETWORK[[:blank:]]*=' .env; then
  compose+=(-f "$release/docker-compose.proxy.yml")
fi
"${compose[@]}" up -d --build --wait --wait-timeout 180
"${compose[@]}" ps --all
# nginx must actually reach api/web/kratos (it resolves them through Docker DNS); fail loudly otherwise.
"$release/infra/scripts/verify-stack.sh" "http://$bind:$port" || {
  echo "Deploy verification FAILED: nginx does not serve the stack. Recent nginx logs:" >&2
  "${compose[@]}" logs --tail=40 nginx >&2 || true
  exit 1
}
echo "Casper ($revision): $origin"
REMOTE
)

printf -v remote_command 'bash -c %q -- %q %q %q %q %q' "$remote_script" "$path" "$port" "$revision" "$bind" "$origin"
git archive "$revision" | ssh -o BatchMode=yes -- "$host" "$remote_command"
