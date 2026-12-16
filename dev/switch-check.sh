#!/bin/sh
# The Rust switch (RTiwfx33), checked on the images: a database migrated by the TS server's image
# (apps/server/Dockerfile) at the current schema, with an account in it, starts under the Rust
# server's image without a migration of its own, which reads that account; and the TS image starts
# on the same database again afterwards (the rollback: the schema and the protocol are the same).
# CI runs it in ci.yml's `selfhost` job; by hand:
#
#   dev/switch-check.sh <TS image> <Rust image>
#
# Its own network, database and containers, removed at the end; no published ports.
set -eu

ts=${1:?usage: dev/switch-check.sh <TS image> <Rust image>}
rs=${2:?usage: dev/switch-check.sh <TS image> <Rust image>}
id=switch-$(od -An -tx1 -N4 /dev/urandom | tr -d ' \n')
net=$id db=$id-db app=$id-app
password=$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')
key=$(head -c 32 /dev/urandom | base64)
cleanup() {
  status=$?
  if [ "$status" != 0 ]; then
    echo "--- failed; the app's last logs:"
    docker logs --tail 60 "$app" 2>&1 || true
  fi
  docker rm -f "$app" "$db" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT INT TERM

# The settings a deployment gives both servers (compose.example.yaml).
env_args() {
  echo "-e DATABASE_URL=postgres://ensydo:$password@$db:5432/ensydo -e ENSYDO_DATA_KEY=$key" \
    "-e ENSYDO_APP_URL=http://localhost:8080"
}
# Starts <image> as the app and waits for its health check (Docker's, the image's own).
start() {
  docker rm -f "$app" >/dev/null 2>&1 || true
  # shellcheck disable=SC2046 # env_args is a list of words on purpose
  docker run -d --name "$app" --network "$net" $(env_args) "$1" >/dev/null
  i=0
  until [ "$(docker inspect -f '{{.State.Health.Status}}' "$app")" = healthy ]; do
    i=$((i + 1))
    if [ "$i" -gt 120 ] || [ "$(docker inspect -f '{{.State.Running}}' "$app")" != true ]; then
      echo "$1 didn't get healthy"
      return 1
    fi
    sleep 1
  done
  echo "$1: healthy"
}
psql() { docker exec "$db" psql -U ensydo -d ensydo -tAc "$1"; }

docker network create "$net" >/dev/null
docker run -d --name "$db" --network "$net" -e POSTGRES_USER=ensydo -e POSTGRES_PASSWORD="$password" \
  -e POSTGRES_DB=ensydo ghcr.io/ensydo/mirror/docker.io/library/postgres:18-alpine@sha256:77f585114c32fbca283dc835b0596f4e52b51b4c6662d7810b2f4084f60a1873 >/dev/null
i=0
until docker exec "$db" pg_isready -h 127.0.0.1 -U ensydo -d ensydo >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -le 60 ] || { echo "the database didn't start"; exit 1; }
  sleep 1
done

echo "--- the TS server migrates the database to the current schema"
start "$ts"
migrations=$(psql 'select count(*) from schema_migrations')
echo "$migrations migrations applied"
[ "$migrations" -gt 0 ] || { echo "the TS server applied no migrations"; exit 1; }
docker exec "$app" node dist/cli.js invite switch@example.com | grep -q http || {
  echo "the TS CLI's invite failed"
  exit 1
}
first=$(psql 'select id from invitations')
docker stop "$app" >/dev/null

echo "--- the Rust server starts on it, migrating nothing"
start "$rs"
if docker logs "$app" 2>&1 | grep -q 'applied migrations'; then
  echo "the Rust server applied migrations of its own:"
  docker logs "$app" 2>&1 | grep 'applied migrations'
  exit 1
fi
[ "$(psql 'select count(*) from schema_migrations')" = "$migrations" ] || {
  echo "schema_migrations changed under the Rust server"
  exit 1
}
# The TS server's checksums are the ones the Rust server computes (db.rs): none is NULL, and no
# file reads as changed (both servers only warn about that, so it's checked here).
[ "$(psql 'select count(*) from schema_migrations where checksum is null')" = 0 ] || {
  echo "the Rust server left migrations without a checksum"
  exit 1
}
if docker logs "$app" 2>&1 | grep 'has changed since it was applied'; then
  echo "the Rust server's migration checksums differ from the TS server's"
  exit 1
fi
# Inviting the same address again replaces the TS server's open invitation, which it finds by the
# address's keyed lookup value: the same data key gives the same value on both servers.
docker exec "$app" /ensydo-server invite switch@example.com | grep -q http || {
  echo "the Rust CLI's invite failed on the TS server's database"
  exit 1
}
now=$(psql 'select id from invitations')
[ "$(echo "$now" | wc -l)" = 1 ] && [ "$now" != "$first" ] || {
  echo "the Rust server didn't find the TS server's invitation by its address (before: $first, now: $now)"
  exit 1
}
docker stop "$app" >/dev/null

echo "--- and the TS server again (the rollback)"
start "$ts"
docker logs "$app" 2>&1 | grep -q 'applied migrations' && {
  echo "the TS server applied migrations after the Rust server"
  exit 1
}
if docker logs "$app" 2>&1 | grep 'has changed since it was applied'; then
  echo "the TS server reads the migrations as changed after the Rust server"
  exit 1
fi
# The TS CLI finds the invitation the Rust server wrote, by the same address.
docker exec "$app" node dist/cli.js invite switch@example.com | grep -q http || {
  echo "the TS CLI's invite failed after the Rust server"
  exit 1
}
last=$(psql 'select id from invitations')
[ "$(echo "$last" | wc -l)" = 1 ] && [ "$last" != "$now" ] || {
  echo "the TS server didn't find the Rust server's invitation by its address (before: $now, now: $last)"
  exit 1
}

echo "--- the switch check passed"
