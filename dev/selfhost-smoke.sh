#!/bin/sh
# The self-hosting quick start (apps/docs, "Quick start"), checked: compose.example.yaml with a .env
# written from .env.example, on the given images instead of a local build. CI runs it on every
# push's images (.github/workflows/ci.yml, job `selfhost`); by hand:
#
#   dev/selfhost-smoke.sh <forge>/<owner>/ensydo:sha-<commit> <forge>/<owner>/ensydo-backup:sha-<commit>
#
# Checks that the stack comes up healthy, the backup service dumped before the app started, the
# app answers /api/health with its database and serves the web app, the admin CLI works and a
# manual dump can be taken. Runs in a temporary directory with its own compose project and no
# published ports, so it touches neither this checkout's .env nor anything else on the host.
set -eu

app_image=${1:?usage: dev/selfhost-smoke.sh <ensydo image> <ensydo-backup image>}
backup_image=${2:?usage: dev/selfhost-smoke.sh <ensydo image> <ensydo-backup image>}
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
  backup:
    image: $backup_image
    build: !reset null
EOF

echo "--- starting the stack ($project)"
compose up -d --no-build --quiet-pull --wait --wait-timeout 300

echo "--- the backup service dumped before the app started"
compose exec -T backup sh -c 'ls /backups/*-before-start.dump'

echo "--- /api/health"
compose exec -T app node -e '
  fetch("http://127.0.0.1:8080/api/health").then((r) => r.json()).then((h) => {
    console.log(JSON.stringify(h));
    process.exit(h.ok && h.db ? 0 : 1);
  }, (e) => { console.error(e); process.exit(1); });'

echo "--- the web app"
compose exec -T app node -e '
  fetch("http://127.0.0.1:8080/").then(async (r) => {
    const html = await r.text();
    console.log(r.status, html.length, "bytes");
    process.exit(r.ok && /<html/i.test(html) ? 0 : 1);
  }, (e) => { console.error(e); process.exit(1); });'

echo "--- admin CLI"
compose exec -T app node dist/cli.js invite smoke@example.com | grep -q 'http' || {
  echo "invite printed no link"
  exit 1
}
echo "invite: ok"

echo "--- a dump by hand"
compose exec -T backup ensydo-backup now
compose exec -T backup sh -c 'ls /backups/*-manual.dump'

echo "--- self-hosting smoke test passed"
