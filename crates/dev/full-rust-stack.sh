#!/usr/bin/env bash
# The web e2e suite on the full Rust stack without Docker (ci.yml's e2e-full-rust in Docker):
# the Rust server (crates/ensydo-server) serving the web app on the Rust kernel, as
# dev/compose.e2e.yaml's three servers (the app on 8080, with paid sync on 8085, invite-only on
# 8086), Postgres and Mailpit.
#   crates/dev/full-rust-stack.sh build     # the server (release), the shim and the web app on it
#   crates/dev/full-rust-stack.sh up        # a fresh database, Mailpit and the servers
#   crates/dev/full-rust-stack.sh e2e [playwright args…]   # the suite (or some) against them
#   crates/dev/full-rust-stack.sh restart   # the servers again, on the same database
#   crates/dev/full-rust-stack.sh servers down|up   # the servers away, then back (an outage)
#   crates/dev/full-rust-stack.sh down
# Needs Postgres (ADMIN_DATABASE_URL: a superuser's URL; default dev/db.sh's) and `mailpit` on the
# PATH (or MAILPIT=<its binary>). Logs in $TMPDIR/ensydo-full-rust/.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
admin=${ADMIN_DATABASE_URL:-postgres://ensydo:ensydo@127.0.0.1:55432/ensydo}
db_url=${admin%/*}/ensydo_full_rust
mailpit=${MAILPIT:-mailpit}
logs=${TMPDIR:-/tmp}/ensydo-full-rust
bin=$root/crates/target/release/ensydo-server
static=$root/apps/web/build

servers() {
  mkdir -p "$logs/files"
  common=(
    DATABASE_URL="$db_url"
    # The e2e servers' fixed data key (apps/server/dev/e2e-server.ts, dev/compose.e2e.yaml)
    ENSYDO_DATA_KEY=CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=
    ENSYDO_FILES_DIR="$logs/files" ENSYDO_VAPID_SUBJECT=mailto:e2e@example.test
    ENSYDO_SMTP_HOST=127.0.0.1 ENSYDO_SMTP_PORT=1025 ENSYDO_SMTP_SECURITY=off
    ENSYDO_SMTP_FROM=ensydo@example.test ENSYDO_AUTH_MAILS_PER_HOUR=100000
    ENSYDO_ANDROID_RELEASES=off ENSYDO_TELEMETRY_DEFAULT=off
    ENSYDO_STATIC_DIR="$static" HOST=127.0.0.1
  )
  env "${common[@]}" PORT=8080 ENSYDO_APP_URL=http://localhost:8080 ENSYDO_PASSWORD_SIGNUP=open \
    ENSYDO_EMAILS_VERIFIED=false ENSYDO_USER_DISCOVERY=on ENSYDO_CALENDAR_ALLOW_HOSTS=127.0.0.1 \
    ENSYDO_FEEDBACK=on ENSYDO_USAGE_STATS=on "$bin" >>"$logs/app.log" 2>&1 &
  echo $! >"$logs/app.pid"
  wait_for 8080
  env "${common[@]}" PORT=8085 ENSYDO_APP_URL=http://localhost:8085 ENSYDO_PASSWORD_SIGNUP=open \
    ENSYDO_BILLING=sandbox ENSYDO_TRIAL_DAYS=14 ENSYDO_TRIAL_KEEP_DAYS=7 ENSYDO_TRIAL_FILES_MB=250 \
    ENSYDO_TRIAL_DAILY_CAP=0 ENSYDO_MIGRATE_ON_START=false "$bin" >>"$logs/billing.log" 2>&1 &
  echo $! >"$logs/billing.pid"
  env "${common[@]}" PORT=8086 ENSYDO_APP_URL=http://localhost:8086 ENSYDO_PASSWORD_SIGNUP=invite \
    ENSYDO_EMAILS_VERIFIED=false ENSYDO_MIGRATE_ON_START=false "$bin" >>"$logs/invite.log" 2>&1 &
  echo $! >"$logs/invite.pid"
  wait_for 8085
  wait_for 8086
}

wait_for() {
  for _ in $(seq 120); do
    curl -sf "http://127.0.0.1:$1/api/health" >/dev/null && return 0
    sleep 0.5
  done
  echo "the server on $1 didn't start: $logs" >&2
  exit 1
}

stop() {
  for name in "$@"; do
    if [ -f "$logs/$name.pid" ]; then
      pid=$(cat "$logs/$name.pid")
      kill "$pid" 2>/dev/null || true
      # A server drains its event streams first: the next one can't have its port until it's gone.
      while kill -0 "$pid" 2>/dev/null; do sleep 0.1; done
    fi
    rm -f "$logs/$name.pid"
  done
}

case "${1:-}" in
  build)
    (cd "$root/crates" && cargo build --locked --release -p ensydo-server)
    "$root/crates/ensydo-wasm/shim/build.sh" --app
    (cd "$root" && ENSYDO_CORE=rust pnpm --filter @ensydo/web build &&
      node apps/server/src/precompress.ts apps/web/build)
    ;;
  up)
    command -v "$mailpit" >/dev/null || { echo "no mailpit: put it on PATH or set MAILPIT" >&2; exit 1; }
    stop app billing invite mailpit
    mkdir -p "$logs"
    psql -q "$admin" -c 'drop database if exists ensydo_full_rust with (force)' \
      -c 'create database ensydo_full_rust'
    "$mailpit" --smtp 127.0.0.1:1025 --listen 127.0.0.1:8025 >"$logs/mailpit.log" 2>&1 &
    echo $! >"$logs/mailpit.pid"
    servers
    echo "up: http://localhost:8080 (logs in $logs)"
    ;;
  restart)
    stop app billing invite
    servers
    echo restarted
    ;;
  # The servers away and back, the database and mail kept (sync-scenarios.spec.ts E2E_OUTAGE_CMD).
  servers)
    case "${2:-}" in
      down) stop app billing invite ;;
      up) servers ;;
      *) echo "servers down|up" >&2 && exit 2 ;;
    esac
    ;;
  e2e)
    shift
    cd "$root/apps/web"
    E2E_BASE_URL=http://localhost:8080 E2E_BILLING_URL=http://localhost:8085 \
      E2E_INVITE_ONLY_URL=http://localhost:8086 E2E_MAILPIT_URL=http://127.0.0.1:8025 \
      E2E_DATABASE_URL="$db_url" E2E_FEED_HOST=127.0.0.1 pnpm exec playwright test "$@"
    ;;
  down) stop app billing invite mailpit ;;
  *)
    sed -n '2,12p' "$0"
    exit 2
    ;;
esac
