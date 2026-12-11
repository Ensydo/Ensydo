#!/bin/sh
# The app's dependency on `backup` in a compose file (default deploy/compose.yaml; also
# compose.example.yaml and the deployment's compose file): the app waits while the backup dumps at its
# start, but a backup whose healthcheck fails or that exits must not keep the app from starting
# (7KwMIUzq: a failed backup healthcheck left ensydo-dev's app Created, 502).
#
#   dev/backup-gate-test.sh [compose file] [app service]
#
# Runs the file's services with stub images (busybox: the app serves a page, the backup's
# healthcheck passes once /tmp/ok exists) under its own compose project, without published ports,
# env files or bind mounts, so nothing of the running instance is touched. Three cases:
#   unhealthy  the backup's healthcheck fails: `up` succeeds and the app runs
#   exited     the backup exits 1 (its start dump kept failing): the same
#   slow       the backup gets healthy after 4 s: the app starts only after that
# Needs Docker Compose >= 2.24 (`!reset`).
set -eu

repo=$(cd "$(dirname "$0")/.." && pwd)
file=$(realpath "${1:-$repo/deploy/compose.yaml}")
app=${2:-app}
dir=$(mktemp -d)
project=ensydo-test-backup-gate-$(basename "$dir" | tr -cd 'a-z0-9')
compose() { docker compose -p "$project" --project-directory "$(dirname "$file")" -f "$file" -f "$dir/override.yaml" "$@"; }
cleanup() {
  status=$?
  compose down -v --remove-orphans -t 0 >/dev/null 2>&1 || true
  rm -rf "$dir"
  exit "$status"
}
trap cleanup EXIT INT TERM

# Required variables (`${X:?…}`; secrets in the deployment's stack) get a placeholder: the stubs ignore them.
for name in $(grep -o '\${[A-Z_][A-Z0-9_]*:?' "$file" | sed 's/^..//; s/:?$//' | sort -u); do
  printenv "$name" >/dev/null || export "$name=test"
done

image=busybox:1.37
docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image" >/dev/null
# Services others wait for with service_completed_successfully.
done=$(grep -B1 'condition: service_completed_successfully' "$file" | sed -n 's/^ *\([a-z0-9_-]*\): *$/\1/p' | sort -u)
# Services besides app and backup (db, volume-owner in the deployment's stack): stubs that are healthy
# or done at once.
others=$(docker compose -p "$project" -f "$file" config --services 2>/dev/null | grep -vx -e "$app" -e backup -e deployer -e site || true)

# Writes the override for a backup that runs $1 (sh) before sleeping, with the healthcheck's
# start period $2 (failures in it don't count, as in the image's 1 h).
override() {
  {
    cat <<EOF
services:
  $app:
    image: $image
    extends: !reset null
    container_name: !reset null
    entrypoint: ['httpd', '-f', '-p', '8080']
    command: !reset []
    env_file: !reset []
    environment: !reset {}
    ports: !reset []
    volumes: !reset []
    tmpfs: !reset []
    user: '0:0'
    healthcheck: { disable: true }
  backup:
    image: $image
    build: !reset null
    extends: !reset null
    entrypoint: ['sh', '-c', '$1; sleep 600']
    command: !reset []
    env_file: !reset []
    environment: !reset {}
    volumes: !reset []
    tmpfs: !reset []
    read_only: false
    restart: 'no'
    user: '0:0'
    healthcheck:
      test: ['CMD', 'test', '-f', '/tmp/ok']
      interval: 1s
      timeout: 1s
      retries: 1
      start_period: $2
      start_interval: 1s
EOF
    for service in $others; do
      # One-shot services (the deployment's volume-owner) exit 0, the rest stay up and healthy.
      run='touch /tmp/ok; sleep 600'
      echo "$done" | grep -qx "$service" && run='true'
      cat <<EOF
  $service:
    image: $image
    extends: !reset null
    container_name: !reset null
    entrypoint: ['sh', '-c', '$run']
    command: !reset []
    environment: !reset {}
    volumes: !reset []
    network_mode: none
    healthcheck:
      test: ['CMD', 'test', '-f', '/tmp/ok']
      interval: 1s
      retries: 1
EOF
    done
    # The file's own networks, as the project's (deploy/compose.yaml's is external: the dev
    # database is on it).
    networks=$(sed -n '/^networks:/,/^[^ #]/p' "$file" | sed -n 's/^  \([a-z0-9_-]*\):.*/\1/p')
    [ -z "$networks" ] || echo 'networks:'
    for network in $networks; do
      cat <<EOF
  $network:
    name: ${project}_$network
    external: false
EOF
    done
  } >"$dir/override.yaml"
}

# up: the app must be running afterwards. $1: name, $2: the backup's script, $3: start period,
# $4: the least seconds `up` has to wait for the backup.
check() {
  name=$1
  override "$2" "$3"
  compose down -v --remove-orphans -t 0 >/dev/null 2>&1 || true
  started=$(date +%s)
  if ! compose up -d "$app" >"$dir/up.log" 2>&1; then
    echo "FAIL $name: up failed"
    sed 's/^/  /' "$dir/up.log"
    return 1
  fi
  took=$(($(date +%s) - started))
  if [ -z "$(compose ps -q --status running "$app")" ]; then
    echo "FAIL $name: $app is not running"
    compose ps -a
    return 1
  fi
  if [ "$took" -lt "$4" ]; then
    echo "FAIL $name: $app started after ${took}s, before the backup was healthy"
    return 1
  fi
  echo "ok   $name: $app running after ${took}s"
}

failed=0
# The healthcheck fails once (retries 1, no start period): unhealthy.
check unhealthy 'true' 0s 0 || failed=1
check exited 'sleep 2; exit 1' 1m 0 || failed=1
# The app waits for the backup's dump.
check slow 'sleep 4; touch /tmp/ok' 1m 4 || failed=1
exit "$failed"
