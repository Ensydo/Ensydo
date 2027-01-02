#!/usr/bin/env bash
# The iOS app with an account, in the simulator (K5EMCfye): logs in to the account the Android
# inspection seeds (apps/android/native/inspect/seed.sh), checks that both devices see each other's
# changes, then takes the screens of screens.txt, and one with the server gone. Needs core.sh sim,
# build.sh, server.sh and the built CLI.
#
#   apps/ios/inspect/inspect.sh <out> <server.sh's dir>
# Env: SMOKE_CLI, the CLI's command (node apps/cli/dist/ensydo.mjs).
set -euo pipefail
out=${1:?usage: inspect.sh <out> <server dir>}
server=$(cd "${2:?usage: inspect.sh <out> <server dir>}" && pwd)
mkdir -p "$out"
out=$(cd "$out" && pwd)
root=$(cd "$(dirname "$0")/../../.." && pwd)
cd "$root"
url=http://127.0.0.1:8080
read -ra cli <<<"${SMOKE_CLI:?set SMOKE_CLI}"

# seed.sh takes these two.
INSPECT=$root/apps/android/native/inspect
# shellcheck source=../../android/native/inspect/seed.sh
. "$INSPECT/seed.sh"
export XDG_CONFIG_HOME=$server/cli-home
mkdir -p "$XDG_CONFIG_HOME"
# (The server is new each time; the pictures show the name.)
email=alex@example.test
password="Inspect$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
ENSYDO_PASSWORD=$password "${cli[@]}" signup "$url" "$email" </dev/null
# On the account's list of devices, which the CLI leaves to the apps: the phone says what it changed.
"${cli[@]/ensydo.mjs/listed.mjs}" "$XDG_CONFIG_HOME/ensydo"
seed >"$out/seed.log" 2>&1 || { tail -20 "$out/seed.log" >&2; exit 1; }
# For its page's picture: by then the logins are too old to add one without the password.
"${cli[@]}" agent add Claude >/dev/null
echo "seeded after $SECONDS s"
# Another account, whose login the server ends in the middle (LockTests).
ended="ended-$email"
ENSYDO_PASSWORD=$password XDG_CONFIG_HOME=$server/cli-ended "${cli[@]}" signup "$url" "$ended" </dev/null
# And one of whose tasks one is deleted for good on another device, unseen by the phone (DraftsTests).
drafts="drafts-$email"
ENSYDO_PASSWORD=$password XDG_CONFIG_HOME=$server/cli-drafts "${cli[@]}" signup "$url" "$drafts" </dev/null

cd apps/ios
. scripts/sim.sh
xcrun simctl status_bar "$sim" override --time 9:41 --batteryState charged --batteryLevel 100 \
  --cellularBars 4 --wifiBars 3
xcrun simctl install "$sim" build/dd/Build/Products/Debug-iphonesimulator/Ensydo.app

# The account's other device: once the phone's task is there, it adds one of its own.
other() {
  for _ in $(seq 1 120); do
    if (cd "$root" && "${cli[@]}" ls 2>/dev/null) | grep -qF "Added on the iPhone"; then
      (cd "$root" && "${cli[@]}" add "Added on the other device" --start today)
      return
    fi
    sleep 2
  done
  echo "the other device never saw the iPhone's task"
}
other >"$out/other.log" 2>&1 &
other=$!
sql() {
  "$(brew --prefix postgresql@17)/bin/psql" "postgres://ensydo@127.0.0.1:5433/ensydo" -v ON_ERROR_STOP=1 \
    -c "set lock_timeout = '10s'" -c "$1"
}
# uuid <short id>: the id as the database has it (the kernel's ids.rs, from_short_id).
uuid() {
  python3 -c '
import string, sys, uuid
digits = string.digits + string.ascii_uppercase + string.ascii_lowercase
n = 0
for c in sys.argv[1]:
    n = n * 62 + digits.index(c)
print(uuid.UUID(int=n))' "$1"
}
# The server stands still while the phone changes the task, and goes on once it's deleted: as the
# server itself stores that (its sync.rs, a purge).
signals=$server/signals
rm -rf "$signals"
trap 'kill -CONT "$(cat "$server/server.pid")" 2>/dev/null || true' EXIT
mkdir -p "$signals"
delete_unseen() {
  local id=
  for _ in $(seq 1 600); do
    id=$(cd "$root" && XDG_CONFIG_HOME=$server/cli-drafts "${cli[@]}" ls --json 2>/dev/null |
      python3 "$INSPECT/task-id.py" "$1" 2>/dev/null) && break
    sleep 2
  done
  [ -n "$id" ] || { echo "the task to delete never came: $1"; return; }
  id=$(uuid "$id")
  kill -STOP "$(cat "$server/server.pid")"
  touch "$signals/away"
  for _ in $(seq 1 120); do
    [ ! -e "$signals/changed" ] || break
    sleep 1
  done
  sql "with s as (update spaces set seq = seq + 1
         where id = (select space_id from records where id = '$id') returning id, seq)
       update records r set key_id = null, ciphertext = null, trashed_at = null, seq = s.seq
       from s where r.space_id = s.id and r.id = '$id'" || true
  kill -CONT "$(cat "$server/server.pid")"
}
delete_unseen "Gone elsewhere" >"$out/deleted.log" 2>&1 &
deleting=$!
# As another device of the account logs this one out: the newest login, which is the phone's, is gone.
# Once the command given says so. Then a file ended-1, ended-2, … tells the test that it's gone.
ends=0
end_login() {
  for _ in $(seq 1 600); do
    if "$@"; then
      sql "delete from sessions where id = (select id from sessions order by created_at desc limit 1)"
      ends=$((ends + 1))
      touch "$signals/ended-$ends"
      return
    fi
    sleep 2
  done
  echo "the login to end never came: $*"
}
ended_has() {
  (cd "$root" && XDG_CONFIG_HOME=$server/cli-ended "${cli[@]}" ls 2>/dev/null) | grep -qF "$1"
}
# The first end waits until the next task is half typed too: an empty form rightly doesn't hold the
# lock, and once the login was gone two seconds after the form opened, before its first letter.
half_typed() {
  [ -e "$signals/typed" ] && ended_has "End this login"
}
{
  end_login half_typed
  end_login ended_has "End it again"
  end_login test -e "$signals/end"
} >"$out/ended.log" 2>&1 &
ending=$!
xcrun simctl io "$sim" recordVideo --codec h264 --force "$out/login.mp4" 2>/dev/null &
recorder=$!
# What iOS says of the keyboard, and of a finger it lost (scripts/shots.sh, `listen`): kept when it's red.
xcrun simctl spawn "$sim" log stream --level debug --style compact --predicate '
  (process == "Ensydo" AND eventMessage CONTAINS[c] "keyboard") OR
  (process == "backboardd" AND (eventMessage CONTAINS "digitizer did disappear" OR
    eventMessage CONTAINS "canceling paths contacts" OR eventMessage CONTAINS "init: <BKDirectTouchState" OR
    eventMessage CONTAINS "unknown digitizer" OR
    eventMessage CONTAINS "previous touch down or range-in event"))' \
  </dev/null >"$out/ios-says.txt" 2>&1 &
listener=$!
# For the count at the end, of green tests too (scripts/tally.py).
note_test() {
  local test=${1#*Tests }
  python3 scripts/tally.py note "${test%%]*}" "$out/tally.txt" || true
}
# As each test fails: when its field had the focus and lost it, and how long the app stood still. The
# next test starts new logs.
watch_tests() {
  local line test started
  while IFS= read -r line; do
    case $line in
    *"Test Case "*" started"*)
      rm -f /tmp/ensydo-touches.json /tmp/ensydo-focus.json /tmp/ensydo-still.json
      started=$(date +%s)
      ;;
    *"Test Case "*" passed ("*) note_test "$line" ;;
    *"Test Case "*" failed ("*)
      note_test "$line"
      test=${line#*Tests }
      test=${test%%]*}
      OUT=$out python3 scripts/lost-finger.py note "$test" "$test" "$started" || true
      python3 scripts/focus.py "$test" || true
      python3 scripts/still.py "$test" || true
      cp /tmp/ensydo-touches.json "$out/$test-touches.json" 2>/dev/null || true
      cp /tmp/ensydo-still.json "$out/$test-still.json" 2>/dev/null || true
      ;;
    esac
  done
}
status=0
# xcodebuild hands TEST_RUNNER_X to the tests as X.
TEST_RUNNER_ENSYDO_SERVER=$url TEST_RUNNER_ENSYDO_EMAIL=$email TEST_RUNNER_ENSYDO_PASSWORD=$password \
  TEST_RUNNER_ENSYDO_ENDED_EMAIL=$ended \
  TEST_RUNNER_ENSYDO_DRAFTS_EMAIL=$drafts TEST_RUNNER_ENSYDO_SIGNALS=$signals \
  TEST_RUNNER_ENSYDO_MAIL_SERVER=http://127.0.0.1:8082 TEST_RUNNER_ENSYDO_MAILS=$server/mails \
  xcodebuild test-without-building -xctestrun "$(scripts/products.sh tests)" \
  -derivedDataPath build/dd -destination "id=$sim" -parallel-testing-enabled NO \
  -collect-test-diagnostics never -only-testing:EnsydoUITests/AccountTests \
  -only-testing:EnsydoUITests/DraftsTests -only-testing:EnsydoUITests/LockTests \
  -only-testing:EnsydoUITests/MailedCodeTests \
  -resultBundlePath "$out/login.xcresult" 2>&1 | tee "$out/login.log" | watch_tests || {
  status=1
  grep -E "error:|failed" "$out/login.log" | sort -u | head -20 || true
}
# The touches the tests tell of.
grep "^ | " "$out/login.log" || true
# Why the app was gone, if it was: iOS writes its report a little later.
crashes() {
  find ~/Library/Logs/DiagnosticReports -name 'Ensydo*.ips' -exec cp {} "$out/" \; 2>/dev/null || true
}
kill "$listener" 2>/dev/null || true
wait "$listener" 2>/dev/null || true
python3 scripts/tally.py tell inspection "$out/tally.txt" "$out/ios-says.txt" || true
if [ "$status" != 0 ]; then
  xcrun simctl spawn "$sim" log show --last 10m --style compact \
    --predicate 'process == "Ensydo" AND (messageType == error OR messageType == fault)' \
    >"$out/app.log" 2>&1 || true
  grep "backboardd\[.*canceling paths contacts.*touching" "$out/ios-says.txt" | cut -c1-23 |
    sed 's/^/ | touch: backboardd cancelled a finger that was down, UTC /' || true
  OUT=$out python3 scripts/lost-finger.py tell "$out/ios-says.txt" "$out/login.log" || true
  # Read before a later start of the app writes one of its own.
  sleep 10
  crashes
  gzip -f "$out/ios-says.txt"
else
  rm -f "$out/ios-says.txt"
fi
kill -INT "$recorder" || true
wait "$recorder" || true
kill "$other" "$ending" "$deleting" 2>/dev/null || true
kill -CONT "$(cat "$server/server.pid")" || true
cat "$out/other.log" "$out/ended.log" "$out/deleted.log"
if [ "$status" != 0 ]; then
  # The screens are still taken, as far as it got; it fails at the end.
  xcrun simctl io "$sim" screenshot "$out/failed.png" 2>/dev/null || true
fi

# look <name> <arguments of Launch>: in light, then the open app turned dark.
look() {
  local name=$1
  shift
  xcrun simctl launch --terminate-running-process "$sim" com.ensydo.ios "$@" >/dev/null
  sleep 5
  xcrun simctl io "$sim" screenshot "$out/$name-light.png" 2>/dev/null
  xcrun simctl ui "$sim" appearance dark
  sleep 2
  xcrun simctl io "$sim" screenshot "$out/$name-dark.png" 2>/dev/null
  xcrun simctl ui "$sim" appearance light
}
# screens <file>: every one it lists. Two that look the same: one of them didn't open.
screens() {
  local seen="" sum same
  while IFS='|' read -r name arguments; do
    case $name in '' | '#'*) continue ;; esac
    # The list's words, as a shell would split them.
    eval "words=($arguments)"
    look "$name" "${words[@]+"${words[@]}"}" </dev/null
    sum=$(shasum "$out/$name-light.png" | cut -d ' ' -f 1)
    same=$(grep -m1 "^$sum " <<<"$seen" | cut -d ' ' -f 2 || true)
    if [ -n "$same" ]; then
      echo "error: the picture of $name is the one of $same: it didn't open" >&2
      status=1
    fi
    seen+="$sum $name"$'\n'
  done <"$1"
}
xcrun simctl ui "$sim" appearance light
screens inspect/screens.txt
echo "looked after $SECONDS s"
# shellcheck source=people.sh
. inspect/people.sh
# The calendar's own host, which the app fetches it from.
mkdir -p "$server/calendar"
python3 inspect/calendar.py "$server/calendar/team.ics"
python3 -m http.server 8090 --bind 127.0.0.1 --directory "$server/calendar" >"$out/calendar.log" 2>&1 &
calendars=$!
if (cd "$root" && people) >"$out/people.log" 2>&1; then
  screens inspect/shared.txt
else
  tail -20 "$out/people.log" >&2
  status=1
fi
kill "$calendars" || true

# What's readable of the account's files goes into no backup of the phone's.
swift inspect/backup.swift "$(xcrun simctl get_app_container "$sim" com.ensydo.ios data)" || status=1

# No server: a cold start shows the same Today.
kill "$(cat "$server/server.pid")"
look today-offline -tab today
echo "inspected after $SECONDS s"
crashes
exit "$status"
