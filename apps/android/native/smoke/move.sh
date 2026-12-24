#!/usr/bin/env bash
# A phone without an account moves into one, end to end on the emulator (a1jkqT0O): the release
# APK, a real server and the CLI as the account's second device.
#   apps/android/native/smoke/move.sh <apk> <out dir>      (env: lib.sh's, as smoke.sh)
# 1. Get started without an account, tasks added; still there after a restart.
# 2. Settings › Profile's Sync: the tasks leave the profile, the log-in opens over the start screen.
# 3. Logged in to an account that has a task of its own: asked, Add.
# 4. Every task is in the app, again after a restart, and on the second device, each once.
# 5. The app's data cleared, a phone's own tasks again, one in a list of its own; Sync, and a new
#    account signed up in the app: all there, after a restart and on a second device, each once.
set -euo pipefail
APK=$1
OUT=$2
mkdir -p "$OUT"
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

report() { echo "$*" | tee -a "$OUT/move.txt"; if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- $*" >> "$GITHUB_STEP_SUMMARY"; fi; }

finish() {
  local code=$?
  if timeout 10 adb get-state > /dev/null 2>&1; then
    timeout 60 adb logcat -d -b main,system,crash > "$OUT/logcat.txt" 2>/dev/null || true
    shot zz-last 2>/dev/null || true
  fi
  touch "$OUT/logcat.txt"
  if [ "$code" -ne 0 ]; then
    local last="$OUT/ui-missing.xml"
    [ -s "$last" ] || last="$OUT/ui.xml"
    if [ -s "$last" ]; then
      echo "the screen showed:"
      python3 "$SMOKE/uitexts.py" "$last" || true
    fi
    echo "the app's warnings:"
    grep -E " [WE] Ensydo[A-Za-z]* *:" "$OUT/logcat.txt" | tail -40 || true
    echo "the driver's last steps:"
    grep -E " [DI] EnsydoDriver *:" "$OUT/logcat.txt" | tail -40 || true
  fi
  if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then
    echo "the app crashed:"
    grep -A 30 "FATAL EXCEPTION" "$OUT/logcat.txt" | head -60
    code=1
  fi
  timeout 20 adb emu kill > /dev/null 2>&1 || true
  exit $code
}
trap finish EXIT

restart() { adb shell am force-stop "$PKG"; adb shell am start -W -n "$PKG/.MainActivity" > /dev/null; }

new_account
"${cli[@]}" add "Task from the CLI"

boot_emulator
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
install_app "$APK"

# --- 1. Without an account ---------------------------------------------------------------------
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
see 'resource-id="start-go"'
shot 01-start
tap start-go
titles=("Phone task one" "Phone task two" "Phone task three")
for t in "${titles[@]}"; do
  tap new-task
  fill new-task-input "$t"
  tap new-task-save
  see "$t"
done
# Files shared to the app become tasks with an attachment, stored on the phone only: one of several
# sealed chunks and a small one.
head -c 3000000 /dev/urandom > "$OUT/big.bin"
printf 'a small file\n' > "$OUT/small.txt"
share_file() { # <file> <type>
  local name id
  name=$(basename "$1")
  adb push "$1" "/sdcard/Download/$name" > /dev/null
  adb shell content call --uri content://media --method scan_file --arg "/storage/emulated/0/Download/$name" > /dev/null || true
  for _ in $(seq 1 20); do
    id=$(adb shell "content query --uri content://media/external/file --projection _id --where \"_display_name='$name'\"" | tr -d '\r' | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -1)
    [ -n "$id" ] && break
    sleep 1
  done
  [ -n "$id" ] || { echo "the phone doesn't list $name" >&2; return 1; }
  adb shell am start -W -n "$PKG/.MainActivity" -a android.intent.action.SEND -t "$2" \
    -d "content://media/external/file/$id" --eu android.intent.extra.STREAM "content://media/external/file/$id" \
    --grant-read-uri-permission > /dev/null
  see "$name"
  sleep 5
  shot "01-shared-$name"
}
share_file "$OUT/big.bin" application/octet-stream
share_file "$OUT/small.txt" text/plain
restart
for t in "${titles[@]}"; do see "$t"; done
shot 02-local-after-restart
report "without an account: ${#titles[@]} tasks there after a restart"

# --- 2. Start syncing, from the profile's card in Settings ----------------------------------------
tap nav-browse
sleep 1
tap account-open
sleep 1
tap open-settings
see 'resource-id="settings-start-sync"'
shot 03-settings-card
tap settings-start-sync
see 'resource-id="start-login"' 120
shot 04-start-over-kept-tasks

# --- 3. Log in, Add ------------------------------------------------------------------------------
sign_in 05-log-in 'resource-id="local-tasks-add"'
shot 06-asked
tap local-tasks-add
for t in "${titles[@]}" "Task from the CLI"; do see "$t" 120; done
shot 07-added
report "in the account's Inbox on the phone: the ${#titles[@]} moved tasks and the account's own"

# --- 4. After a restart, and on the second device ----------------------------------------------------
for t in "${titles[@]}"; do cli_sees "$t"; done
restart
for t in "${titles[@]}" "Task from the CLI"; do see "$t"; done
! grep -q 'resource-id="local-tasks"' "$OUT/ui.xml" || { echo "asked again after the move was over" >&2; exit 1; }
shot 08-after-restart
"${cli[@]}" ls > "$OUT/cli-ls.txt"
for t in "${titles[@]}" "Task from the CLI"; do
  n=$(grep -cF "$t" "$OUT/cli-ls.txt" || true)
  [ "$n" = 1 ] || { echo "the second device lists \"$t\" $n times, not once" >&2; exit 1; }
done
report "after a restart: all there, not asked again; on the second device: each once"
# The attachments, byte for byte, from the server on the second device.
for f in big.bin small.txt; do
  got=
  for _ in $(seq 1 60); do
    id=$("${cli[@]}" ls --json 2>/dev/null | python3 -c 'import json,sys
d=json.load(sys.stdin)
d=d if isinstance(d,list) else d.get("tasks",d.get("items",[]))
print(next((t["id"] for t in d if sys.argv[1] in t.get("title","")),""))' "$f" || true)
    if [ -n "$id" ] && "${cli[@]}" file "$id" "$f" --out "$OUT/got-$f" --force > /dev/null 2>"$OUT/cli-file.txt"; then got=1; break; fi
    sleep 3
  done
  [ -n "$got" ] || { echo "the second device never got $f" >&2; cat "$OUT/cli-file.txt" >&2; exit 1; }
  cmp "$OUT/$f" "$OUT/got-$f"
done
report "the attachments (3 MB and a small one) are on the second device, byte for byte"
# Both ways: the second device's change to a moved task reaches the phone.
"${cli[@]}" add "Added after the move"
see "Added after the move" 150
report "the second device's new task reached the phone"

# --- 5. A new account, signed up in the app, and a list of one's own ------------------------------
adb shell am force-stop "$PKG"
adb shell pm clear "$PKG" > /dev/null
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
see 'resource-id="start-go"'
tap start-go
# Opens the list $1, unless it's what shows already (its task $2).
open_list() {
  sleep 3
  dump > "$OUT/ui.xml"
  if ! grep -qF "$2" "$OUT/ui.xml"; then
    tap nav-browse
    sleep 1
    tap "$1"
  fi
  see "$2"
}
add_task() { tap new-task; fill new-task-input "$1"; tap new-task-save; see "$1"; }
add_task "Inbox task"
tap nav-browse
sleep 1
tap browse-new
tap List  # a menu's entry: its window shows no testTags
fill list-name "Garden"
hide_keyboard
tap list-save
sleep 2
shot 10-own-list
add_task "Garden task"
shot 11-task-in-own-list
restart
open_list Garden "Garden task"
tap nav-browse
sleep 1
tap account-open
sleep 1
tap open-settings
tap settings-start-sync
see 'resource-id="start-login"' 120
shot 12-start-again

# "Sync my devices" shows only for a server that sells sync, so by Log in's switch to the same form.
open_sign_in
fill signin-server "$app_server"
hide_keyboard
tap signin-mode
new_email="smoke-new-$(date +%s)-$RANDOM@example.test"
fill signin-email "$new_email"
fill signin-password "$password" secret
shot 13-sign-up
keyed=
asked=
there=
end=$((SECONDS + 300))
while [ "$SECONDS" -lt "$end" ]; do
  dump > "$OUT/ui.xml"
  if grep -q 'resource-id="signin-error"' "$OUT/ui.xml"; then
    echo "sign-up failed: $(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" signin-error text)" >&2
    cp "$OUT/ui.xml" "$OUT/ui-missing.xml"
    exit 1
  elif grep -q 'resource-id="rk-key"' "$OUT/ui.xml"; then
    keyed=1
    shot 14-recovery-key
    tap rk-next
  elif grep -q 'resource-id="local-tasks-add"' "$OUT/ui.xml"; then
    asked=1
    shot 15-asked
    tap local-tasks-add
  elif grep -q 'resource-id="signup-submit"' "$OUT/ui.xml"; then
    tap signup-submit
  elif [ -n "$keyed" ] && grep -qF "Inbox task" "$OUT/ui.xml"; then
    there=1
    break
  fi
  sleep 2
done
[ -n "$there" ] || { echo "the tasks never came into the new account" >&2; cp "$OUT/ui.xml" "$OUT/ui-missing.xml"; exit 1; }
shot 16-new-account
report "signed up in the app: the recovery key was shown (asked about the tasks: ${asked:-no})"

# The new account's second device.
export XDG_CONFIG_HOME="$OUT/cli-home-new"
mkdir -p "$XDG_CONFIG_HOME"
"${cli[@]}" login "$host_server" "$new_email" < /dev/null
cli_sees "Inbox task"
cli_sees "Garden task" Garden
restart
open_list Inbox "Inbox task"
! grep -q 'resource-id="local-tasks"' "$OUT/ui.xml" || { echo "asked again after the move was over" >&2; exit 1; }
open_list Garden "Garden task"
shot 17-own-list-in-the-account
"${cli[@]}" ls > "$OUT/cli-ls-new.txt"
"${cli[@]}" ls Garden > "$OUT/cli-ls-garden.txt"
[ "$(grep -cF "Inbox task" "$OUT/cli-ls-new.txt")" = 1 ] || { echo "the second device doesn't list the Inbox task once" >&2; exit 1; }
[ "$(grep -cF "Garden task" "$OUT/cli-ls-garden.txt")" = 1 ] || { echo "the second device doesn't list the list's task once" >&2; exit 1; }
report "a new account: the Inbox task and the own list with its task are there after a restart, and on the second device once each"
echo "move: passed"
