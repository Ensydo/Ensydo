#!/usr/bin/env bash
# The local e2e stack (Playwright's webServer, apps/web/playwright.config.ts; the Android device
# tests): a fresh database (ensydo_e2e), Mailpit, and the Rust server (crates/ensydo-server,
# release build) serving apps/web/build three times, as dev/compose.e2e.yaml's servers: the app on
# 8790, with paid sync (BILLING=sandbox) on 8795 and invite-only sign-up on 8796, one database.
# TEST_INSTANCE=n moves the ports by 10·n (dev/test-instance.ts) and the database to ensydo_e2e_n.
# TEST_KEEP_DB=1 keeps the database of the last run. Needs Postgres (dev/db.sh) and Mailpit on the
# PATH (or MAILPIT=<its binary>; https://mailpit.axllent.org). Runs until it's stopped.
set -euo pipefail
set -x
unset LD_PRELOAD FAKETIME FAKETIME_SHARED # only the server itself runs on the other day
root=$(cd "$(dirname "$0")/.." && pwd)
n=${TEST_INSTANCE:-0}
port=$((8790 + 10 * n))
admin=${TEST_ADMIN_DATABASE_URL:-postgres://ensydo:ensydo@127.0.0.1:55432/ensydo}
db=ensydo_e2e$([ "$n" = 0 ] || echo "_$n")
db_url=${admin%/*}/$db
bin=$root/crates/target/release/ensydo-server
mailpit=${MAILPIT:-mailpit}
tmp=${TMPDIR:-/tmp}/ensydo-e2e-$port

command -v "$mailpit" >/dev/null || { echo "no mailpit: put it on PATH or set MAILPIT" >&2; exit 1; }
[ -n "${TEST_ADMIN_DATABASE_URL:-}" ] || "$root/dev/db.sh"
(cd "$root/crates" && cargo build --locked --release -p ensydo-server)
if [ -z "${TEST_KEEP_DB:-}" ]; then
  psql -q "$admin" -c "drop database if exists $db with (force)" -c "create database $db"
fi
rm -rf "$tmp" && mkdir -p "$tmp/files"

pids=()
trap 'kill "${pids[@]}" 2>/dev/null; wait' EXIT INT TERM
"$mailpit" --listen "127.0.0.1:$((8025 + 10 * n))" --smtp "127.0.0.1:$((1025 + 10 * n))" \
  >"$tmp/mailpit.log" 2>&1 &
pids+=($!)

common=(
  DATABASE_URL="$db_url"
  # The e2e servers' fixed data key (dev/compose.e2e.yaml, e2e/helpers.ts E2E_DATA_KEY)
  ENSYDO_DATA_KEY=CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=
  ENSYDO_FILES_DIR="$tmp/files" ENSYDO_VAPID_SUBJECT=mailto:e2e@example.test
  ENSYDO_SMTP_HOST=127.0.0.1 ENSYDO_SMTP_PORT=$((1025 + 10 * n)) ENSYDO_SMTP_SECURITY=off
  ENSYDO_SMTP_FROM=ensydo@example.test ENSYDO_AUTH_MAILS_PER_HOUR=100000
  ENSYDO_ANDROID_RELEASES=off ENSYDO_TELEMETRY_DEFAULT=off
  ENSYDO_STATIC_DIR="$root/apps/web/build" HOST=127.0.0.1
)
serve() { # <port> <log> <env>…
  local p=$1 log=$2
  shift 2
  env "${common[@]}" PORT="$p" ENSYDO_APP_URL="http://127.0.0.1:$p" "$@" faketime -f "+${DAYS}d" "$bin" >"$tmp/$log.log" 2>&1 &
  pids+=($!)
  for _ in $(seq 240); do
    curl -sf "http://127.0.0.1:$p/api/health" >/dev/null && return 0
    sleep 0.25
  done
  echo "the server on $p didn't start:" >&2
  tail -n 20 "$tmp/$log.log" >&2
  exit 1
}
# The app; Playwright waits for its /api/health. Passkeys need a host name: localhost.
serve "$port" app ENSYDO_PASSWORD_SIGNUP=open ENSYDO_EMAILS_VERIFIED=false \
  ENSYDO_USER_DISCOVERY=on ENSYDO_CALENDAR_ALLOW_HOSTS=localhost,127.0.0.1 ENSYDO_FEEDBACK=on \
  ENSYDO_USAGE_STATS=on ENSYDO_SUPPORT_URL=https://donate.example.test/ \
  ENSYDO_PASSKEY_ORIGINS="http://localhost:$port"
# Paid sync, for e2e/billing.spec.ts: the same database.
serve $((port + 5)) billing ENSYDO_PASSWORD_SIGNUP=open ENSYDO_BILLING=sandbox \
  ENSYDO_TRIAL_DAYS=14 ENSYDO_TRIAL_KEEP_DAYS=7 ENSYDO_TRIAL_FILES_MB=250 ENSYDO_TRIAL_DAILY_CAP=0 \
  ENSYDO_MIGRATE_ON_START=false
# Invite-only sign-up and no user discovery, as app.ensydo.com (e2e/share-invite.spec.ts).
serve $((port + 6)) invite ENSYDO_PASSWORD_SIGNUP=invite ENSYDO_EMAILS_VERIFIED=false \
  ENSYDO_MIGRATE_ON_START=false
echo "e2e servers on http://127.0.0.1:$port (+5 billing, +6 invite-only), Mailpit on $((8025 + 10 * n)); logs in $tmp"
wait
