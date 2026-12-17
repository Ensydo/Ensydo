#!/usr/bin/env bash
# The native app's emulator smoke run (CI: .github/workflows/native-app.yml): an x86_64 emulator,
# the APK, a real Rust server and the CLI as a second device of the same account.
#   apps/android/native/smoke/smoke.sh <apk> <out dir>
# Env: SMOKE_CLI (the CLI's command, e.g. "node apps/cli/dist/ensydo.mjs"), SMOKE_HOST_SERVER (the
# server as this machine reaches it), SMOKE_APP_SERVER (as the emulator does: http://10.0.2.2:<port>),
# SMOKE_RUNS (cold starts to time, default 5). Writes screenshots, logcat and cold-start.txt to
# <out>, and the cold-start lines to $GITHUB_STEP_SUMMARY when it's set.
#
# Steps: the CLI signs up and adds a task; the app signs in (its keys come from the account's key
# blob, then live in the Keystore) and shows that task; the app adds one and ticks the CLI's, and the
# CLI sees both; the CLI adds another, and the app's next cold start, timed to the list painted,
# shows it; a reminder fires with the app's process gone, and its Done reaches the CLI; the app
# logs out from the account sheet.
set -euo pipefail
# ${#var} counts characters (a password field's dots) only in a UTF-8 locale.
export LC_ALL=C.UTF-8
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
APK=$1
OUT=$2
mkdir -p "$OUT"
read -ra cli <<< "${SMOKE_CLI:?set SMOKE_CLI}"
host_server=${SMOKE_HOST_SERVER:?set SMOKE_HOST_SERVER}
app_server=${SMOKE_APP_SERVER:?set SMOKE_APP_SERVER}
runs=${SMOKE_RUNS:-5}
SDK=${ANDROID_HOME:-$ANDROID_SDK_ROOT}
IMAGE="system-images;android-35;google_apis;x86_64"
PKG=com.ensydo.nativeapp
export PATH="$SDK/cmdline-tools/latest/bin:$SDK/platform-tools:$SDK/emulator:$PATH"

# The second device: the CLI, in a home of its own.
export XDG_CONFIG_HOME="$OUT/cli-home"
mkdir -p "$XDG_CONFIG_HOME"
email="smoke-$(date +%s)-$RANDOM@example.test"
# Letters and digits only: adb's `input text` mangles the rest.
password="Smoke$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
export ENSYDO_PASSWORD=$password
"${cli[@]}" signup "$host_server" "$email" < /dev/null
"${cli[@]}" add "Task from the CLI"

# avdmanager and the emulator look for AVDs in different default places on some images.
export ANDROID_AVD_HOME="$HOME/.android/avd"
mkdir -p "$ANDROID_AVD_HOME"
sdkmanager --install "$IMAGE" emulator platform-tools > /dev/null < <(yes)
echo no | avdmanager create avd -n smoke -k "$IMAGE" -d pixel_6 --force > /dev/null
nohup emulator -avd smoke -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect \
  > "$OUT/emulator.log" 2>&1 &
booted=
for _ in $(seq 1 150); do
  [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && booted=1 && break
  sleep 2
done
if [ -z "$booted" ]; then
  echo "the emulator didn't boot:" >&2
  tail -40 "$OUT/emulator.log" >&2
  exit 1
fi
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
# The screen stays on: an app off screen stops polling, and step 4 waits for a poll.
adb shell svc power stayon true
adb install -r "$APK"
# Reminders may show without the app asking first (its dialog would cover the screens the run taps).
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS
adb logcat -c
# The driver's trace (each effect's kind, each server call's path, status and time; never content).
adb shell setprop log.tag.EnsydoDriver DEBUG

shot() { adb exec-out screencap -p > "$OUT/$1.png"; }
# Prints the screen's UI tree, or nothing when uiautomator can't read it yet ("null root node"
# while a window is still coming up): the callers retry, and `set -e` mustn't end the run on it.
dump() { adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1 && adb shell cat /sdcard/ui.xml || true; }
# Taps the centre of the first node whose text, content-desc or resource-id (testTag) matches.
tap() {
  local bounds
  for _ in $(seq 1 20); do
    dump > "$OUT/ui.xml"
    bounds=$(python3 "$HERE/uifind.py" "$OUT/ui.xml" "$1")
    if [ -n "$bounds" ]; then
      # shellcheck disable=SC2086 # "x y"
      adb shell input tap $bounds
      return 0
    fi
    sleep 1
  done
  echo "not found: $1" >&2
  dump > "$OUT/ui-missing.xml"
  return 1
}
# Waits until the screen shows this text (up to $2 seconds, default 60), measured by the clock:
# a dump can take seconds on the emulator. Stops early when the sign-in sheet shows its error.
see() {
  local end=$((SECONDS + ${2:-60}))
  while [ "$SECONDS" -lt "$end" ]; do
    dump > "$OUT/ui.xml"
    grep -qF "$1" "$OUT/ui.xml" && return 0
    if grep -q 'resource-id="signin-error"' "$OUT/ui.xml"; then
      echo "the sign-in failed while waiting for: $1" >&2
      break
    fi
    sleep 1
  done
  echo "never saw: $1" >&2
  cp "$OUT/ui.xml" "$OUT/ui-missing.xml"
  return 1
}
type_text() { adb shell input text "$(printf '%s' "$1" | sed 's/ /%s/g')"; }
# Fills a text field (by testTag): taps it, waits until it has the focus (else the keys land in the
# field before it), empties it and types, then reads it back and types again when keys were lost.
# A secret field shows a dot for each character, so only its length is compared.
fill() {
  local tag=$1 want=$2 secret=${3:-} got focused
  for _ in $(seq 1 3); do
    tap "$tag"
    focused=
    for _ in $(seq 1 10); do
      dump > "$OUT/ui.xml"
      [ "$(python3 "$HERE/uiattr.py" "$OUT/ui.xml" "$tag" focused)" = true ] && focused=1 && break
      sleep 1
    done
    # Without the focus the keys would land in the field before it: tap it again.
    if [ -z "$focused" ]; then
      echo "$tag: didn't take the focus, tapping it again" >&2
      continue
    fi
    # The keyboard can still be bound to the field before it for a moment after the focus moved.
    sleep 1
    adb shell input keyevent KEYCODE_MOVE_END
    got=$(python3 "$HERE/uiattr.py" "$OUT/ui.xml" "$tag" text)
    # shellcheck disable=SC2046 # one keycode per word
    adb shell input keyevent $(printf 'KEYCODE_DEL %.0s' $(seq 1 $((${#got} + 2))))
    type_text "$want"
    dump > "$OUT/ui.xml"
    got=$(python3 "$HERE/uiattr.py" "$OUT/ui.xml" "$tag" text)
    if [ -n "$secret" ]; then [ "${#got}" = "${#want}" ] && return 0; else [ "$got" = "$want" ] && return 0; fi
    echo "$tag: the typed text didn't arrive whole, again" >&2
  done
  echo "$tag: couldn't type into it" >&2
  return 1
}
# The id of the task with this title, from the node tagged task-<id> that holds it.
task_id() {
  local id
  for _ in $(seq 1 10); do
    dump > "$OUT/ui.xml"
    id=$(task_id_in "$OUT/ui.xml" "$1")
    [ -n "$id" ] && { echo "$id"; return 0; }
    sleep 1
  done
  return 1
}
task_id_in() {
  python3 - "$1" "$2" <<'PY'
import re, sys
xml = open(sys.argv[1], encoding="utf-8").read()
# The row's tag comes first, its title somewhere inside it.
for m in re.finditer(r'resource-id="task-([0-9a-f-]+)"', xml):
    rest = xml[m.end():]
    nxt = rest.find('resource-id="task-')
    if 'text="%s"' % sys.argv[2] in (rest if nxt < 0 else rest[:nxt]):
        print(m.group(1))
        break
PY
}
# Retries a CLI listing until it shows the title (the CLI syncs on each call).
cli_sees() {
  local title=$1
  shift
  for _ in $(seq 1 30); do
    "${cli[@]}" ls "$@" 2>/dev/null | grep -qF "$title" && return 0
    sleep 2
  done
  echo "the CLI never saw: $title" >&2
  "${cli[@]}" ls "$@" >&2 || true
  return 1
}

finish() {
  local code=$?
  # A stuck run: where the app's threads are, Java and native (Rust), before the logcat is read.
  if [ "$code" -ne 0 ]; then
    local pid
    pid=$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r' || true)
    if [ -n "$pid" ] && adb root > /dev/null 2>&1 && timeout 60 adb wait-for-device; then
      adb shell debuggerd -j "$pid" > "$OUT/threads-java.txt" 2>&1 || true
      adb shell debuggerd -b "$pid" > "$OUT/threads-native.txt" 2>&1 || true
    fi
  fi
  # The crash buffer too, so a crash isn't lost when the main buffer wraps.
  adb logcat -d -b main,system,crash > "$OUT/logcat.txt" 2>/dev/null || true
  shot zz-last 2>/dev/null || true
  # In the job's log too (the artifact isn't always at hand): what the screen showed, and the
  # app's warnings and the driver's last steps (kinds, paths, statuses and times; never content).
  if [ "$code" -ne 0 ]; then
    local last="$OUT/ui-missing.xml"
    [ -s "$last" ] || last="$OUT/ui.xml"
    if [ -s "$last" ]; then
      echo "the screen showed:"
      python3 "$HERE/uitexts.py" "$last" || true
    fi
    echo "the app's warnings:"
    grep -E " [WE] Ensydo[A-Za-z]* *:" "$OUT/logcat.txt" | tail -40 || true
    echo "the driver's last steps:"
    grep -E " [DI] EnsydoDriver *:" "$OUT/logcat.txt" | tail -60 || true
  fi
  if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then
    echo "the app crashed:"
    grep -A 30 "FATAL EXCEPTION" "$OUT/logcat.txt" | head -60
    code=1
  fi
  adb emu kill > /dev/null 2>&1 || true
  exit $code
}
trap finish EXIT

# 1. Sign in. The first start has no session: the sign-in sheet.
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
# Keys meant for one field can still land in the one before it (the server read
# "…example.test", run 49883993977), so read every field back and fill again what's wrong.
filled=
for _ in 1 2 3; do
  fill signin-server "$app_server"
  fill signin-email "$email"
  fill signin-password "$password" secret
  dump > "$OUT/ui.xml"
  [ "$(python3 "$HERE/uiattr.py" "$OUT/ui.xml" signin-server text)" = "$app_server" ] &&
    [ "$(python3 "$HERE/uiattr.py" "$OUT/ui.xml" signin-email text)" = "$email" ] && filled=1 && break
  echo "the sign-in fields changed after they were filled, filling them again" >&2
done
if [ -z "$filled" ]; then
  echo "the sign-in fields kept changing after they were filled" >&2
  exit 1
fi
shot 01-sign-in
tap signin-submit
# Argon2id on the emulator's CPU, then the first sync. Right after boot the emulator's network
# can still refuse the connection to the host ("unreachable", queue run 49711672863): the sheet
# says so and stays open, so try again as a person would, a few times, and say so in the log.
# The emulator's route to the host (10.0.2.2) can refuse it for the whole run (every try within a
# second, run 49955963352): from the second such try on, the app signs in through adb's reverse
# tunnel instead (127.0.0.1 on the device is the server's port here), which doesn't go through it.
tunnel=
for try in 1 2 3 4 5; do
  see "Task from the CLI" 180 && break
  # Only when this try failed as unreachable (the app's warning, not the sheet's wording).
  [ "$try" -lt 5 ] && [ "$(adb logcat -d -s Ensydo:W | grep -c 'sign-in failed: unreachable')" -ge "$try" ] || exit 1
  echo "the sign-in couldn't reach the server (try $try), signing in again" >&2
  if [ "$try" -ge 2 ] && [ -z "$tunnel" ]; then
    tunnel="http://127.0.0.1:${app_server##*:}"
    adb reverse "tcp:${app_server##*:}" "tcp:${host_server##*:}" > /dev/null
    echo "the emulator doesn't reach $app_server, signing in at $tunnel through adb's tunnel" >&2
    fill signin-server "$tunnel"
  fi
  sleep $((try * 3))
  tap signin-submit
done
shot 02-list-synced

# 2. Add a task in the app, and tick the CLI's.
tap new-task
tap new-task-input
type_text "Task from the phone"
tap new-task-save
see "Task from the phone"
id=$(task_id "Task from the CLI") || true
[ -n "$id" ] || { echo "no row for the CLI's task" >&2; exit 1; }
tap "check-$id"
shot 03-added-and-ticked
cli_sees "Task from the phone"
cli_sees "Task from the CLI" --done

# Rename the phone's task on its card; the CLI sees the new title.
id=$(task_id "Task from the phone") || true
[ -n "$id" ] || { echo "no row for the phone's task" >&2; exit 1; }
tap "task-$id"
fill card-title "Renamed on the phone"
tap new-task-save
# The row itself, once the card has closed (its 420 ms ride; task_id reads from a row tag on).
sleep 2
task_id "Renamed on the phone" > /dev/null || { echo "no row renamed on the phone" >&2; exit 1; }
cli_sees "Renamed on the phone"

# Give it a start on its card's When picker (Tomorrow); the CLI sees the date.
# @feature:tasks.due-date
id=$(task_id "Renamed on the phone") || true
tap "task-$id"
tap when-open
tap pick-tomorrow
shot 03b-when-picker
tap when-done
tap new-task-save
for _ in $(seq 1 30); do
  "${cli[@]}" ls 2>/dev/null | grep -F "Renamed on the phone" | grep -q "start 20" && break
  sleep 2
done
"${cli[@]}" ls 2>/dev/null | grep -F "Renamed on the phone" | grep -q "start 20" || { echo "the CLI never saw the phone's start date" >&2; "${cli[@]}" ls >&2 || true; exit 1; }

# 3. Another device's change reaches the app's next cold start; each start is timed from the
# process's start to the last opened list painted (MainActivity's EnsydoStart line).
"${cli[@]}" add "Second from the CLI"
times=()
for i in $(seq 1 "$runs"); do
  adb shell am force-stop "$PKG"
  # Not cleared (finish() reads every crash of the run): this start's line is its process's.
  adb shell am start -W -n "$PKG/.MainActivity" > "$OUT/am-start-$i.txt"
  pid=$(adb shell pidof "$PKG" | tr -d '\r')
  [ -n "$pid" ] || { echo "start $i: the app isn't running" >&2; exit 1; }
  ms=
  for _ in $(seq 1 60); do
    ms=$(adb logcat -d --pid="$pid" -s EnsydoStart:I | sed -n 's/.*listPainted \([0-9]*\) ms.*/\1/p' | head -1)
    [ -n "$ms" ] && break
    sleep 0.5
  done
  [ -n "$ms" ] || { echo "start $i: the list never painted" >&2; exit 1; }
  times+=("$ms")
  echo "cold start $i: $ms ms"
done
see "Second from the CLI" 60
shot 04-cold-start-synced

# 4. While the app stays open, another device's change arrives by itself (the sync poll: its
# first poll comes 15–45 s after a sync, the next ones later).
"${cli[@]}" add "Third from the CLI"
see "Third from the CLI" 150
shot 05-polled

# 5. A reminder fires with the app's process gone, and its Done writes without opening the app
# (9XB7nBy1). The CLI adds a task due in three minutes by the phone's clock and zone, reminded
# then; once the app has it, the app goes to the background and its process is killed (not
# force-stopped, which would cancel its alarms, as no user does).
zone=$(adb shell getprop persist.sys.timezone | tr -d '\r')
phone_now=$(adb shell date +%s | tr -d '\r')
due=$(TZ=${zone:-UTC} date -d "@$((phone_now + 180))" '+%Y-%m-%d %H:%M')
TZ=${zone:-UTC} "${cli[@]}" add "Reminder from the CLI" --start "$due" --remind 0
see "Reminder from the CLI" 150
adb shell input keyevent KEYCODE_HOME
sleep 2
adb shell am kill "$PKG"
fired=
for _ in $(seq 1 120); do
  adb shell dumpsys notification --noredact | grep -qF "android.title=String (Reminder from the CLI)" &&
    fired=1 && break
  sleep 3
done
[ -n "$fired" ] || { echo "the reminder never showed" >&2; exit 1; }
adb shell cmd statusbar expand-notifications
sleep 2
shot 06-reminder
done_at=
for _ in $(seq 1 10); do
  dump > "$OUT/ui.xml"
  done_at=$(python3 "$HERE/uibelow.py" "$OUT/ui.xml" "Reminder from the CLI" Done)
  [ -n "$done_at" ] && break
  sleep 1
done
[ -n "$done_at" ] || { echo "no Done under the reminder" >&2; cp "$OUT/ui.xml" "$OUT/ui-missing.xml"; exit 1; }
# shellcheck disable=SC2086 # "x y"
adb shell input tap $done_at
adb shell cmd statusbar collapse
cli_sees "Reminder from the CLI" --done
if adb shell dumpsys notification --noredact | grep -qF "android.title=String (Reminder from the CLI)"; then
  echo "the reminder's notification stayed after Done" >&2
  exit 1
fi

# 6. Log out from the account sheet (Browse's head): the sign-in sheet comes back. Just after its
# cold start the app may still hold changes the server hasn't got: then "Log out anyway?" asks,
# and Log out there goes on. The reminder's Done left the app's process gone: open it first.
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
tap nav-browse
tap account-open
shot 07-account
tap logout
for _ in $(seq 1 30); do
  dump > "$OUT/ui.xml"
  grep -q 'resource-id="signin-email"' "$OUT/ui.xml" && break
  if grep -q 'resource-id="logout-confirm"' "$OUT/ui.xml"; then
    echo "the log-out found changes the server hasn't got: logging out anyway" >&2
    shot 07-logout-anyway
    tap logout-confirm
  fi
  sleep 1
done
grep -q 'resource-id="signin-email"' "$OUT/ui.xml" || { echo "no sign-in sheet after logging out" >&2; cp "$OUT/ui.xml" "$OUT/ui-missing.xml"; exit 1; }
shot 08-logged-out

# @feature:account.sign-up
# A second account, made in the app: the server's methods, then (this server mails no code) the
# sign-up itself, and its recovery key shown once.
fill signin-server "$app_server"
tap signin-mode
new_email="smoke-new-$(date +%s)-$RANDOM@example.test"
fill signin-email "$new_email"
fill signin-password "$password" secret
for _ in $(seq 1 60); do
  dump > "$OUT/ui.xml"
  grep -q 'resource-id="rk-key"' "$OUT/ui.xml" && break
  if grep -q 'resource-id="signup-code"' "$OUT/ui.xml"; then
    echo "the server asked for an emailed code: the smoke's server mails none" >&2
    exit 1
  fi
  if grep -q 'resource-id="signin-error"' "$OUT/ui.xml"; then
    echo "sign-up failed: $(python3 "$HERE/uiattr.py" "$OUT/ui.xml" signin-error text)" >&2
    exit 1
  fi
  # Until the server's methods are in, the button waits; a tap while signing up does nothing.
  grep -q 'resource-id="signup-submit"' "$OUT/ui.xml" && tap signup-submit
  sleep 2
done
grep -q 'resource-id="rk-key"' "$OUT/ui.xml" || { echo "no recovery key after signing up" >&2; cp "$OUT/ui.xml" "$OUT/ui-missing.xml"; exit 1; }
tap rk-next
for _ in $(seq 1 30); do
  dump > "$OUT/ui.xml"
  grep -q 'resource-id="rk-key"' "$OUT/ui.xml" || break
  sleep 1
done
grep -q 'resource-id="rk-key"' "$OUT/ui.xml" && { echo "the recovery key didn't close" >&2; exit 1; }
shot 09-signed-up

sorted=$(printf '%s\n' "${times[@]}" | sort -n)
median=$(echo "$sorted" | sed -n "$(((runs + 1) / 2))p")
{
  echo "Cold start to the last opened list painted (goal ≤ 1000 ms; CI emulator, software GPU):"
  echo "median ${median} ms over ${runs} starts: ${times[*]}"
} | tee "$OUT/cold-start.txt"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### Native app: cold start to the last list painted"
    echo
    echo "**${median} ms** median over ${runs} cold starts (${times[*]} ms); goal ≤ 1000 ms."
    echo "Emulator on a shared runner with a software GPU: a trend, not a phone's number."
  } >> "$GITHUB_STEP_SUMMARY"
fi
echo "smoke: passed"
