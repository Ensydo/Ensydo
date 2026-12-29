#!/usr/bin/env bash
# A throwaway Ensydo server at http://127.0.0.1:8080, for inspect.sh and the driver's account tests
# (rust.yml): Postgres from Homebrew, or the empty database DATABASE_URL names, and the workspace's own server, as the Android app's smoke run has
# in containers (apps/android/native/smoke/compose.yaml). Writes the server's process id to
# <dir>/server.pid.
#
# With PLANS=1 there's a second one at :8081 on the same database, where sync is paid for: an account
# syncs there once it started the free trial. Its process id is in <dir>/plans.pid.
#
# With MAILS=1 there's one at :8082 that mails its codes and links: to mail.py, which keeps them in
# <dir>/mails/<address>/ and sends none. It has a database of its own: any server on a database takes
# its due reminders, and one that can't mail would keep them from being mailed. Process ids in
# <dir>/mailing.pid and <dir>/mail.pid.
#
#   apps/ios/inspect/server.sh <dir>
set -euo pipefail
dir=${1:?usage: server.sh <dir>}
mkdir -p "$dir/web" "$dir/files"
dir=$(cd "$dir" && pwd)
root=$(cd "$(dirname "$0")/../../.." && pwd)
if [ -z "${DATABASE_URL:-}" ]; then
  export LC_ALL=en_US.UTF-8 HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1
  # Homebrew fails now and then on a fresh runner (its own sandbox, a download).
  for try in 1 2 3; do
    brew list postgresql@17 >/dev/null 2>&1 && break
    brew install --quiet postgresql@17 >"$dir/brew.log" 2>&1 && break
    echo "brew install, try $try:" >&2
    tail -20 "$dir/brew.log" >&2
    [ "$try" -lt 3 ] || exit 1
    sleep 20
  done
  pg=$(brew --prefix postgresql@17)/bin
  "$pg/initdb" -D "$dir/pg" -U ensydo --auth=trust >"$dir/initdb.log"
  "$pg/pg_ctl" -D "$dir/pg" -l "$dir/pg.log" -o "-p 5433 -c listen_addresses=127.0.0.1 -k ''" -w start >/dev/null
  "$pg/createdb" -h 127.0.0.1 -p 5433 -U ensydo ensydo
  DATABASE_URL=postgres://ensydo@127.0.0.1:5433/ensydo
fi
# The tests make more accounts from one address than the server allows in an hour (20): in this
# database every rate limit stays at its first hit.
uncounted() {
  "${pg:+$pg/}psql" "$DATABASE_URL" -q -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create or replace function uncounted() returns trigger language plpgsql as
  $$ begin new.count := least(new.count, 1); return new; end $$;
create or replace trigger uncounted before insert or update on rate_limits
  for each row execute function uncounted();
SQL
}
# The server won't start without a web app; nothing here opens it.
echo '<!doctype html><title>Ensydo</title>' >"$dir/web/index.html"
# The data key is the e2e servers' (dev/compose.e2e.yaml): test data only.
start() { # <name> <port> [VAR=value…]
  local name=$1 port=$2
  shift 2
  env DATABASE_URL="$DATABASE_URL" \
    ENSYDO_DATA_KEY=CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk= \
    ENSYDO_APP_URL="http://localhost:$port" PORT="$port" STATIC_DIR="$dir/web" \
    ENSYDO_FILES_DIR="$dir/files" ENSYDO_PASSWORD_SIGNUP=open \
    ENSYDO_ANDROID_RELEASES=off ENSYDO_TELEMETRY_DEFAULT=off ENSYDO_USAGE_STATS=on "$@" \
    nohup "${ENSYDO_SERVER_BIN:-$root/crates/target/debug/ensydo-server}" >"$dir/$name.log" 2>&1 &
  echo $! >"$dir/$name.pid"
  for _ in $(seq 1 60); do
    curl -sf "http://127.0.0.1:$port/api/health" >/dev/null && return
    sleep 1
  done
  echo "the server didn't start:" >&2
  tail -20 "$dir/$name.log" >&2
  exit 1
}
start server 8080
uncounted
# The first account made on a server is its admin's, who syncs free and is never offered a trial. The
# tests sign up side by side, so whichever came first would get it: it's taken before they start.
admin() { # <port>
  "${pg:+$pg/}psql" "$DATABASE_URL" -Atc "select 1 from users where role = 'admin' limit 1" | grep -q 1 ||
    curl -sSf -o /dev/null -H 'content-type: application/json' \
      -d '{"email":"admin@example.com","password":"a test server admin password"}' \
      "http://127.0.0.1:$1/api/auth/password/signup"
}
[ -z "${PLANS:-}" ] || {
  start plans 8081 ENSYDO_BILLING=sandbox
  admin 8081
}
[ -z "${MAILS:-}" ] || {
  mkdir -p "$dir/mails"
  nohup python3 "$root/apps/ios/inspect/mail.py" 8025 "$dir/mails" >"$dir/mail.log" 2>&1 &
  echo $! >"$dir/mail.pid"
  "${pg:+$pg/}psql" "$DATABASE_URL" -q -c 'create database ensydo_mailing'
  DATABASE_URL=${DATABASE_URL%/*}/ensydo_mailing
  start mailing 8082 ENSYDO_SMTP_HOST=127.0.0.1 ENSYDO_SMTP_PORT=8025 ENSYDO_SMTP_SECURITY=off \
    ENSYDO_SMTP_FROM=ensydo@example.test ENSYDO_EMAILS_VERIFIED=false
  uncounted
}
