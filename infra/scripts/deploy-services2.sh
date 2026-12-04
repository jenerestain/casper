#!/usr/bin/env bash
# Deploy a committed Casper snapshot over SSH, keeping configuration and data on the server.
set -euo pipefail

host=${CASPER_DEPLOY_HOST:-root@192.168.0.32}
path=${CASPER_DEPLOY_PATH:-/root/services/casper}
port=${CASPER_DEPLOY_PORT:-18088}

if [[ $path != /* || $path == / || ! $port =~ ^[1-9][0-9]{0,4}$ ]] || (( port > 65535 )); then
  echo "Set an absolute CASPER_DEPLOY_PATH and a valid CASPER_DEPLOY_PORT." >&2
  exit 1
fi

cd "$(dirname "$0")/../.."
revision=$(git rev-parse HEAD)
remote_script=$(cat <<'REMOTE'
set -euo pipefail
path=$1
port=$2
revision=$3
docker compose version
bind=$(tailscale ip -4)
if [[ ! $bind =~ ^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]{1,3}\.[0-9]{1,3}$ ]]; then
  echo "Tailscale did not return a tailnet IPv4 address." >&2
  exit 1
fi
origin=http://$bind:$port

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
           -e 's|^KRATOS_DEV_FLAG=.*|KRATOS_DEV_FLAG=--dev|' "$stage/.env"
    mv -- "$stage/.env" .env
  )
fi

for setting in "CASPER_BIND_ADDR=$bind" "CASPER_HTTP_PORT=$port" "CASPER_PUBLIC_URL=$origin" "KRATOS_DEV_FLAG=--dev"; do
  if ! grep -Fxq -- "$setting" .env; then
    echo "Update $PWD/.env to match $setting before deploying." >&2
    exit 1
  fi
  export "$setting"
done

if [[ ! -d $release ]]; then
  mv -- "$stage" "$release"
fi

compose=(docker compose --project-name casper --env-file "$PWD/.env" -f "$release/docker-compose.yml")
"${compose[@]}" up -d --build --wait --wait-timeout 180
"${compose[@]}" ps --all
echo "Casper ($revision): $origin"
REMOTE
)

printf -v remote_command 'bash -c %q -- %q %q %q' "$remote_script" "$path" "$port" "$revision"
git archive "$revision" | ssh -o BatchMode=yes -- "$host" "$remote_command"
