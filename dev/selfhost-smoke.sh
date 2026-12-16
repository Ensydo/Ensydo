#!/bin/sh
# The self-hosting quick start (apps/docs, "Quick start"), checked: compose.example.yaml with a .env
# written from .env.example, on the given images instead of a local build. CI runs it on every
# push's images (.github/workflows/ci.yml, job `selfhost`); by hand:
#
#   dev/selfhost-smoke.sh <forge>/<owner>/ensydo:sha-<commit>
#
# Checks that the stack comes up healthy, the app answers /api/health with its database and serves
# the web app, the admin CLI (/ensydo-server <command>) works and the docs' dump command (self-hosting, "Backups") writes a
# dump pg_restore can read and its attachments copy works. Runs in a temporary directory with its own compose project and no
# published ports, so it touches neither this checkout's .env nor anything else on the host.
set -eu

app_image=${1:?usage: dev/selfhost-smoke.sh <ensydo image>}
# The example's postgres:18-alpine, from CI's copy (dev/mirror-images): Docker Hub answers shared
# runners with 429.
db_image=ghcr.io/ensydo/mirror/docker.io/library/postgres:18-alpine@sha256:77f585114c32fbca283dc835b0596f4e52b51b4c6662d7810b2f4084f60a1873
repo=$(cd "$(dirname "$0")/.." && pwd)
dir=$(mktemp -d)
project=ensydo-selfhost-$(basename "$dir" | tr -cd 'a-z0-9')
compose() { docker compose -p "$project" --project-directory "$dir" -f "$dir/compose.example.yaml" -f "$dir/override.yaml" "$@"; }
cleanup() {
  status=$?
  if [ "$status" != 0 ]; then
    echo "--- failed; logs:"
    compose logs --no-color --tail 80 || true
  fi
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$dir"
  exit "$status"
}
trap cleanup EXIT INT TERM

cp "$repo/compose.example.yaml" "$dir/"
# The quick start's .env: the example with the three settings it asks for filled in.
sed -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')|" \
  -e "s|^ENSYDO_DATA_KEY=.*|ENSYDO_DATA_KEY=$(head -c 32 /dev/urandom | base64)|" \
  -e 's|^ENSYDO_APP_URL=.*|ENSYDO_APP_URL=http://localhost:8080|' \
  -e 's|^TZ=.*|TZ=UTC|' "$repo/.env.example" >"$dir/.env"
grep -q '^POSTGRES_PASSWORD=.' "$dir/.env" || { echo ".env.example has no POSTGRES_PASSWORD= line"; exit 1; }
grep -q '^ENSYDO_DATA_KEY=.' "$dir/.env" || { echo ".env.example has no ENSYDO_DATA_KEY= line"; exit 1; }
cat >"$dir/override.yaml" <<EOF
services:
  app:
    image: $app_image
    build: !reset null
    ports: !reset []
  db:
    image: $db_image
EOF

echo "--- starting the stack ($project)"
compose up -d --no-build --quiet-pull --wait --wait-timeout 300

echo "--- /api/health"
# The app's image has no shell and no Node (distroless, the Rust server): its own health check,
# then the answer itself from the database's container (Alpine's busybox wget), over the stack's
# network.
compose exec -T app /ensydo-server health
health=$(compose exec -T db wget -qO- http://app:8080/api/health)
echo "$health"
echo "$health" | grep -q '"ok":true' && echo "$health" | grep -q '"db":true' || {
  echo "/api/health isn't ok with its database"
  exit 1
}

echo "--- the web app"
# As APP_URL's host: the server serves the page only to the host it's at, as a browser asks.
compose exec -T db wget -qO- --header 'Host: localhost:8080' http://app:8080/ | grep -qi '<html' || {
  echo "/ served no page"
  exit 1
}
echo "page: ok"

echo "--- admin CLI"
compose exec -T app /ensydo-server invite smoke@example.com | grep -q 'http' || {
  echo "invite printed no link"
  exit 1
}
echo "invite: ok"

echo "--- a dump, as the docs take it"
compose exec -T db pg_dump -U ensydo --format=custom --exclude-table-data=sync_epoch ensydo >"$dir/ensydo.dump"
compose exec -T db pg_restore --list <"$dir/ensydo.dump" | grep -q 'TABLE DATA public users' || {
  echo "the dump has no users table"
  exit 1
}
echo "dump: $(wc -c <"$dir/ensydo.dump") bytes"
compose cp app:/data/files "$dir/files"
echo "attachments copied"

echo "--- self-hosting smoke test passed"
