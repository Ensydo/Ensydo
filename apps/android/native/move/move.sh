#!/usr/bin/env bash
# The switch on a real Android (CI: native-inspect.yml, `what: move`): installs released APKs of the
# Capacitor app, fills them (old-app.ts), updates them to the native app built as com.ensydo.app and
# checks that nothing is lost and nobody has to sign in again (s0w7UGSM).
#   apps/android/native/move/move.sh <native apk> <out dir> <old apk> [<older apk>]
# Env: smoke.sh's (SMOKE_CLI, SMOKE_HOST_SERVER, SMOKE_APP_SERVER), MOVE_CASES (which, default all;
# "look:copy" is the case `copy` in German, with the largest letters, and what TalkBack makes of it: look.sh),
# INSPECT_TASKS (the large account's tasks, default 3000).
# The APKs are signed anew with one throwaway key: the released ones carry the release key, and an
# update needs both signed the same. The cases go on after one that failed; the run is red then.
set -euo pipefail
MOVE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
OUT=$2
mkdir -p "$OUT/apks"
OUT=$(cd "$OUT" && pwd)
export OUT SMOKE_APP_ID=com.ensydo.app
# The Capacitor app wants WebView 125 or newer; android-35's image has 124, where it only asks for an update.
export SMOKE_IMAGE="system-images;android-36;google_apis;x86_64"
# With swiftshader_indirect the emulator crashes when the WebView first draws there (dev/android-smoke.sh uses this too).
export SMOKE_GPU=swangle_indirect
# shellcheck source=../smoke/lib.sh
. "$MOVE/../smoke/lib.sh"
# shellcheck source=../inspect/seed.sh
. "$MOVE/../inspect/seed.sh"
# shellcheck source=../inspect/talkback.sh
. "$MOVE/../inspect/talkback.sh"
# shellcheck source=look.sh
. "$MOVE/look.sh"
# shellcheck source=ways.sh
. "$MOVE/ways.sh"
RELEASED=$3
OLDEST=${4:-$3}
MAIN="$PKG/com.ensydo.nativeapp.MainActivity"

keytool -genkeypair -keystore "$OUT/apks/key" -storepass android -keypass android -alias move \
  -keyalg RSA -keysize 2048 -validity 30 -dname CN=test 2> /dev/null
signer=$(find "$SDK/build-tools" -name apksigner | sort -V | tail -1)
sign() { "$signer" sign --ks "$OUT/apks/key" --ks-pass pass:android --out "$OUT/apks/$2.apk" "$1"; }
: > "$OUT/apks/secrets"
sign "$1" native
sign "$RELEASED" released
sign "$OLDEST" oldest
# The way back (docs/native-switch.md): the Capacitor app in a later release, so numbered above the
# native build (native-app.yml's `successor`). Android refuses a lower number.
python3 "$MOVE/version-code.py" "$RELEASED" "$OUT/apks/undo-unaligned.apk" 2000000001
"$(dirname "$signer")/zipalign" -f 4 "$OUT/apks/undo-unaligned.apk" "$OUT/apks/undo-unsigned.apk"
sign "$OUT/apks/undo-unsigned.apk" undo
# And the switch once more after that: this very app, numbered above the way back.
python3 "$MOVE/version-code.py" "$1" "$OUT/apks/again-unaligned.apk" 2000000002
"$(dirname "$signer")/zipalign" -P 16 -f 4 "$OUT/apks/again-unaligned.apk" "$OUT/apks/again-unsigned.apk"
sign "$OUT/apks/again-unsigned.apk" again
rm "$OUT/apks/"{undo,again}-{unaligned,unsigned}.apk

# Connecting to a WebView has no time limit of its own in Playwright. Its log says where it stopped.
old() {
  local log="$OUT/old-app-$(date +%s)-$1.log" code
  for _ in 1 2 3; do
    code=0
    DEBUG=pw:android,pw:protocol timeout -k 5 300 node "$MOVE/old-app.ts" "$@" 2> "$log" || code=$?
    # The connection dropped before the app was touched, so it's safe to start again.
    [ "$code" -eq 75 ] || break
    echo "old-app.ts $1: lost the emulator before its first tap" >&2
    timeout 60 adb wait-for-device || true
  done
  # Whole pages and scripts are in it: the start of each line will do.
  cut -c1-400 "$log" | tail -n 4000 > "$log.short" && mv "$log.short" "$log"
  [ "$code" -eq 0 ] || { grep -v ' pw:' "$log" | tail -n 30 >&2; echo "old-app.ts $1: exit $code" >&2; }
  return "$code"
}
network() {
  if [ "$1" = on ]; then adb reverse tcp:8080 "tcp:${host_server##*:}" > /dev/null; else adb reverse --remove-all; fi
}
fresh() { # <old apk>: the Capacitor app on a phone that never had one
  adb uninstall "$PKG" > /dev/null 2>&1 || true
  device sh -c "'rm -f /data/local/tmp/fill'"
  # Whole, not streamed while it runs: the app mustn't wait for adb.
  adb install --no-incremental -r -g "$OUT/apks/$1.apk" > /dev/null
  keep_log
}
# The log of the case so far, on top of what's kept of it: a case may start over with a new phone.
keep_log() {
  device logcat -d -b main,system,crash >> "$OUT/logcat-$running.txt" || true
  adb logcat -c
}
# The app's own lines of that log.
app_log() { grep -E " (Ensydo[A-Za-z]*|RecoveryKey|LocalMove|AndroidRuntime) *:" "$OUT/logcat-$1.txt" || true; }
# The screen, for a check of what isn't on it: never an empty answer, which has nothing on it either.
whole_screen() {
  for _ in $(seq 1 10); do
    dump > "$OUT/ui.xml"
    ! grep -q '<node' "$OUT/ui.xml" || return 0
    sleep 1
  done
  echo "the screen can't be read" >&2
  return 1
}
update() {
  device am force-stop "$PKG"
  adb install --no-incremental -r "$OUT/apks/native.apk"
  dressed
}
undo() {
  device am force-stop "$PKG"
  adb install --no-incremental -r "$OUT/apks/undo.apk"
}
again() {
  device am force-stop "$PKG"
  adb install --no-incremental -r "$OUT/apks/again.apk"
  dressed
  # The first move's lines are gone: what's logged from now on is the second one's.
  adb logcat -c
}
open_native() { device am start -W -n "$MAIN" > /dev/null; }
# Waits for the move's own line in the log ($1: a pattern), up to $2 seconds.
logged() {
  local end=$((SECONDS + ${2:-120}))
  while [ "$SECONDS" -lt "$end" ]; do
    device logcat -d -s EnsydoMove | grep -q "$1" && return 0
    sleep 1
  done
  echo "the move never logged: $1" >&2
  return 1
}
no_sign_in() {
  whole_screen
  ! grep -qE 'resource-id="(start-login|signin-email|move-in-retry)"' "$OUT/ui.xml" || { echo "it asks to sign in, or the move failed" >&2; return 1; }
}

# The phone's Keystore forgets its key, as Android does: the entry itself. The app's files stay as they are.
lose_key() {
  local lost
  lost=$(device "sqlite3 /data/misc/keystore/persistent.sqlite \"delete from keyentry where alias='ensydo-vault'; select changes();\"" | tr -d '\r')
  [ "$lost" = 1 ] || { echo "the Keystore had no such key: $lost" >&2; return 1; }
}

# Signed in, a change not synced yet, no network at the first start.
case_account() {
  new_account
  "${cli[@]}" add "Task from the CLI"
  fresh released
  old sign-in "$email"
  old add "Not synced yet"
  network off
  update
  open_native
  logged "moved, unreadable 0" 180
  see "Not synced yet"
  see "Task from the CLI"
  no_sign_in
  shot account-offline
  network on
  "${cli[@]}" add "Added after the update"
  device am force-stop "$PKG"
  open_native
  cli_sees "Not synced yet"
  see "Added after the update" 150
  shot account-synced
}

# Tasks on this phone only: no server has a copy. Then the old app again: its data is as it was.
case_local() {
  head -c 400000 /dev/urandom > "$OUT/holiday.bin"
  fresh released
  old start-local
  old add "Only on this phone" "With a file"
  old attach "With a file" "$OUT/holiday.bin"
  network off
  update
  open_native
  logged "moved, unreadable 0" 180
  see "Only on this phone"
  no_sign_in
  shot local
  tap "task-$(task_id "With a file")"
  see "holiday.bin"
  shot local-file
  undo
  old sees "Only on this phone" "With a file"
}

# What the oldest release there is wrote. Without an account: today's server syncs with no app that old.
case_oldest() {
  fresh oldest
  old start-local
  old add "Only on this phone"
  update
  open_native
  logged "moved, unreadable 0" 180
  see "Only on this phone"
  no_sign_in
  shot oldest
}

# Back to the old app with an account: its own data opens as it was, still signed in, it fetches
# what changed meanwhile, and what both apps sent is there once.
case_undo() {
  new_account
  "${cli[@]}" add "Task from the CLI"
  fresh released
  old sign-in "$email"
  old add "Not synced yet"
  network on
  update
  open_native
  logged "moved, unreadable 0" 180
  cli_sees "Not synced yet"
  "${cli[@]}" add "Added after the update"
  see "Added after the update" 150
  network off
  undo
  old sees "Task from the CLI" "Not synced yet"
  network on
  old add --online "Added after going back"
  old sees --online "Added after the update"
  cli_sees "Added after going back"
  [ "$("${cli[@]}" ls | grep -cF "Not synced yet")" -eq 1 ] || { echo "a task is there twice" >&2; return 1; }
  shot undo
}

add_native() {
  tap new-task
  fill new-task-input "$1"
  tap new-task-save
  see "$1"
}
once() { # <title>...: the CLI finds each exactly once
  local title
  for title in "$@"; do
    cli_sees "$title"
    [ "$("${cli[@]}" ls | grep -cF "$title")" -eq 1 ] || { echo "there twice: $title" >&2; return 1; }
  done
}

# The switch, undone, and done again (docs/native-switch.md): what either app has made in between, and
# no server knows of yet, is there once.
case_again() {
  new_account
  "${cli[@]}" add "Task from the CLI"
  fresh released
  old sign-in "$email"
  old add "Not synced yet"
  network off
  update
  open_native
  logged "moved, unreadable 0" 180
  add_native "Made in the new app"
  undo
  old sees "Not synced yet"
  old add "Made after going back"
  again
  open_native
  logged "joined: " 180
  logged "moved, unreadable 0" 60
  no_sign_in
  for title in "Task from the CLI" "Not synced yet" "Made in the new app" "Made after going back"; do see "$title"; done
  shot again
  network on
  device am force-stop "$PKG"
  open_native
  once "Task from the CLI" "Not synced yet" "Made in the new app" "Made after going back"
  see "Made after going back"
  no_sign_in
}

# The same without an account: nowhere else is any of it.
case_again-local() {
  head -c 400000 /dev/urandom > "$OUT/holiday.bin"
  fresh released
  old start-local
  old add "Only on this phone" "With a file"
  old attach "With a file" "$OUT/holiday.bin"
  network off
  update
  open_native
  logged "moved, unreadable 0" 180
  add_native "Made in the new app"
  undo
  old sees "Only on this phone"
  old add "Made after going back"
  again
  open_native
  logged "joined: " 180
  logged "moved, unreadable 0" 60
  # It says that something deleted for good may be back.
  tap move-in-continue
  no_sign_in
  for title in "Only on this phone" "Made in the new app" "Made after going back"; do see "$title"; done
  dump > "$OUT/ui.xml"
  [ "$(grep -oF 'text="Only on this phone"' "$OUT/ui.xml" | wc -l)" -le 1 ] || { echo "a task is there twice" >&2; return 1; }
  shot again-local
  tap "task-$(task_id "With a file")"
  see "holiday.bin"
}

# Somebody else logged in to the old app after the undo: their tasks are the ones here, and the first
# account's, with what never synced, wait for its log-in.
case_again-other() {
  local first_email first_password
  new_account
  "${cli[@]}" add "Task from the CLI"
  first_email=$email first_password=$password
  fresh released
  old sign-in "$email"
  network off
  update
  open_native
  logged "moved, unreadable 0" 180
  add_native "Made in the new app"
  undo
  old log-out
  cp -r "$OUT/cli-home" "$OUT/cli-first"
  new_account
  "${cli[@]}" add "Of the second account"
  "${cli[@]}" add "Task from the CLI"
  old sign-in "$email"
  again
  open_native
  logged "moved, unreadable 0" 180
  see "Task from the CLI"
  dump > "$OUT/ui.xml"
  ! grep -qF "Made in the new app" "$OUT/ui.xml" || { echo "it shows somebody else's task" >&2; return 1; }
  no_sign_in
  shot again-other
  tap nav-browse
  tap account-open
  tap logout
  tap logout-ask-confirm
  tap start-lost 60
  see 'resource-id="lost' 60
  shot again-other-kept
  network on
  tap lost-login-1
  app_server=http://localhost:8080
  email=$first_email password=$first_password
  export ENSYDO_PASSWORD=$password
  sign_in "" "Made in the new app"
  shot again-other-back
  export XDG_CONFIG_HOME="$OUT/cli-first"
  once "Task from the CLI" "Made in the new app"
}

# A large account, and the app killed again and again in the middle.
case_killed() {
  local i
  new_account
  bulk "${INSPECT_TASKS:-3000}" 40
  "${cli[@]}" add "Task from the CLI"
  fresh released
  old sign-in "$email"
  old add "Not synced yet"
  network off
  update
  for i in 1 2 3 4 5 6 7 8; do
    open_native
    sleep "$((i / 4)).$((RANDOM % 10))"
    device am kill "$PKG"
    device am force-stop "$PKG"
  done
  device logcat -d -s EnsydoMove
  open_native
  # It may have got through before the last kill.
  logged "moved, unreadable 0" 300
  see "Not synced yet"
  no_sign_in
  shot killed
  network on
  device am force-stop "$PKG"
  open_native
  cli_sees "Not synced yet"
}

# Never signed in: the new app's start screen.
case_nobody() {
  fresh released
  device monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > /dev/null
  sleep 15
  update
  open_native
  see 'resource-id="start-login"'
  shot nobody
}

# Logging out in the new app takes the old one's data too: only the old one can say that it's gone.
case_logout() {
  new_account
  "${cli[@]}" add "Task from the CLI"
  fresh released
  old sign-in "$email"
  update
  open_native
  logged "moved, unreadable 0" 180
  see "Task from the CLI"
  tap nav-browse
  tap account-open
  tap logout
  tap logout-ask-confirm
  see 'resource-id="start-login"' 60
  logged "the old copy: Data gone" 120
  shot logout
  device am force-stop "$PKG"
  adb install --no-incremental -r -d "$OUT/apks/released.apk"
  old gone
}

# The phone loses its Keystore key after the move (1vUnh4mw): the app says so, and the log-in brings back
# what had never synced.
case_lostkey() {
  new_account
  "${cli[@]}" add "Task from the CLI"
  fresh released
  old sign-in "$email"
  old add "Not synced yet"
  network off
  update
  open_native
  logged "moved, unreadable 0" 180
  see "Not synced yet"
  device am force-stop "$PKG"
  lose_key
  open_native
  see 'resource-id="lost' 120
  shot lostkey
  heard lostkey 10
  network on
  tap lost-login-0
  # The address the old app was signed in at: another one is another account.
  app_server=http://localhost:8080
  sign_in "" "Not synced yet"
  shot lostkey-back
  cli_sees "Not synced yet"
  [ "$("${cli[@]}" ls | grep -cF "Not synced yet")" -eq 1 ] || { echo "a task is there twice" >&2; return 1; }
}

# The old app's data waits for its account (the key was lost before the update). Meanwhile somebody starts
# without one, and Start syncing leads into that very account: what waited comes in, then what's new.
case_join() {
  new_account
  "${cli[@]}" add "Task from the CLI"
  fresh released
  old sign-in "$email"
  old add "Not synced yet"
  device am force-stop "$PKG"
  lose_key
  update
  open_native
  tap move-in-login
  # The start screen, with or without its log-in sheet over it.
  see 'resource-id="start-go"'
  sleep 2
  for _ in 1 2; do
    dump > "$OUT/ui.xml"
    # The first closes the keyboard, if it was open.
    ! grep -q 'resource-id="signin-email"' "$OUT/ui.xml" || device input keyevent BACK
    sleep 1
  done
  tap start-go
  # The tour's first hint takes the first tap.
  tap guide-skip
  tap new-task
  fill new-task-input "Made meanwhile"
  tap new-task-save
  see "Made meanwhile"
  shot join-meanwhile
  tap nav-browse
  tap account-open
  tap start-syncing
  network on
  # The start screen with its ways again: they have an account.
  tap start-login 60
  see 'resource-id="signin-' 60
  app_server=http://localhost:8080
  shot join-sign-in
  # It offers a new account first: they have one.
  dump > "$OUT/ui.xml"
  ! grep -q 'resource-id="signup-submit"' "$OUT/ui.xml" || tap signin-mode
  sign_in "" 'resource-id="local-tasks-add"'
  shot join-question
  tap local-tasks-add
  see "Made meanwhile" 120
  see "Not synced yet"
  logged "moved, unreadable 0" 10
  shot join
  cli_sees "Not synced yet"
  cli_sees "Made meanwhile"
  [ "$("${cli[@]}" ls | grep -cE "Not synced yet|Made meanwhile|Task from the CLI")" -eq 3 ] || { echo "a task is there twice, or missing" >&2; return 1; }
}

# A profile without an account stayed on the phone when somebody logged in: the old app asked what becomes
# of its tasks and got no answer. The new app has both, asks the same, and Add brings them in.
case_left() {
  new_account
  "${cli[@]}" add "Task from the CLI"
  head -c 400000 /dev/urandom > "$OUT/holiday.bin"
  fresh released
  old start-local
  old add "Made before the account" "With a file"
  old attach "With a file" "$OUT/holiday.bin"
  old log-out
  old sign-in --asked "$email"
  network off
  update
  open_native
  logged "moved, unreadable 0" 180
  see 'resource-id="local-tasks-add"' 120
  shot left-asked
  network on
  tap local-tasks-add
  see "Made before the account" 120
  see "Task from the CLI"
  shot left
  cli_sees "Made before the account"
  cli_sees "With a file"
  [ "$("${cli[@]}" ls | grep -cE "Made before the account|With a file|Task from the CLI")" -eq 3 ] || { echo "a task is there twice, or missing" >&2; return 1; }
}

# What was on its way when the phone updated: a new task half typed, and one from quick add that the old
# app hadn't taken in yet.
case_unsaved() {
  fresh released
  old start-local
  old add "Only on this phone"
  old write "Half typed"
  device am force-stop "$PKG"
  device am start -W -n "$PKG/.QuickAddActivity" -a com.ensydo.app.NEW_TASK > /dev/null
  see 'resource-id="com.ensydo.app:id/qa_title"'
  type_text "From quick add"
  see "From quick add"
  # Stopped before its background work gets to it.
  device "input keyevent KEYCODE_ENTER; sleep 1; am force-stop $PKG"
  device "test -s /data/data/$PKG/files/native/queue.json" || { echo "nothing was waiting" >&2; return 1; }
  update
  open_native
  logged "moved, unreadable 0" 180
  see "Only on this phone"
  see "From quick add"
  shot unsaved
  tap new-task
  see "Half typed"
  shot unsaved-draft
}

# Hardly any space left: it says so, and goes on once there is some.
case_full() {
  local kb spare
  fresh released
  old start-local
  old add "Only on this phone"
  update
  device am force-stop "$PKG"
  kb=$(device df -k /data | awk 'NR==2 {print $4}' | tr -d '\r')
  # The file system keeps some of what it calls free for itself: how much differs.
  for spare in 3000 10000 20000 30000; do
    device fallocate -l "$(((kb - spare) * 1024))" /data/local/tmp/fill && break
    device rm -f /data/local/tmp/fill
  done
  device df -k /data
  device ls /data/local/tmp/fill
  open_native
  see 'resource-id="move-in-retry"' 120
  shot full
  heard full 4
  device rm /data/local/tmp/fill
  tap move-in-retry
  see "Only on this phone" 120
  shot full-then-moved
}

# Types a new recovery key again, as it stood there. It's in no log.
note_key() {
  local key
  see 'resource-id="rk-key"' 60
  heard "$1-key" 9
  dump > "$OUT/ui.xml"
  # In lines of some groups each.
  key=$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" rk-key text | tr '\n' '-')
  noted=${key%-}
  [ "${#noted}" -gt 20 ] || { echo "no recovery key to read" >&2; return 1; }
  tap rk-next
  fill rk-confirm "$noted"
  heard "$1-again" 6
  tap rk-save
}

# Tasks on this phone only that can't be moved (something is in the new store's place): "Save a copy" really
# saves one, the move still goes through once it can, and on a phone with nothing else the copy brings all back.
case_copy() {
  local data=/data/data/$PKG zip owner
  head -c 400000 /dev/urandom > "$OUT/holiday.bin"
  device "rm -f /sdcard/Download/ensydo-backup-*"
  fresh released
  old start-local
  old add "Only on this phone" "With a file"
  old attach "With a file" "$OUT/holiday.bin"
  network off
  update
  owner=$(device stat -c %U "$data" | tr -d '\r')
  device "mkdir -p $data/no_backup/ensydo.db/in-the-way && chown -R $owner:$owner $data/no_backup && restorecon -R $data/no_backup"
  open_native
  logged "failed: disk" 180
  see 'resource-id="move-in-retry"'
  shot copy-failed
  heard copy-failed 4
  tap move-in-retry
  # From the second time on.
  see 'resource-id="move-in-copy"' 180
  shot copy-offered
  heard copy-offered 6
  tap move-in-copy
  note_key copy
  # Android's own picker, at Downloads.
  touch "android:id/button1"
  see 'resource-id="move-in-title"' 60
  shot copy-saved
  heard copy-saved 5
  zip=$(device "ls /sdcard/Download/ensydo-backup-*.zip" | tr -d '\r')
  adb pull "$zip" "$OUT/copy.zip" > /dev/null
  python3 -m zipfile -t "$OUT/copy.zip"
  python3 -m zipfile -l "$OUT/copy.zip"
  # Nothing of the old data was touched by it: the move goes through now.
  device rm -r "$data/no_backup/ensydo.db"
  tap move-in-retry
  logged "moved, unreadable 0" 180
  see "Only on this phone"
  shot copy-then-moved
  # The same phone with nothing on it but the file.
  device pm clear "$PKG" > /dev/null
  dressed
  open_native
  tap start-restore
  tap restore-pick
  touch "${zip##*/}"
  fill restore-key "$noted"
  shot copy-restore
  heard copy-restore 6
  tap restore-run
  # The start screen makes way for the tasks themselves.
  see "Only on this phone" 120
  shot copy-restored
  heard copy-restored 4
  tap "task-$(task_id "With a file")"
  see "holiday.bin"
  shot copy-restored-file
}

# The move as it runs, long enough to see (INSPECT_TASKS), and a new recovery key in Settings after it.
case_running() {
  local i
  new_account
  bulk "${INSPECT_TASKS:-3000}" 40
  "${cli[@]}" add "Task from the CLI"
  fresh released
  old sign-in "$email"
  update
  if [ -n "$look" ]; then
    talkback on
    device am start -n "$MAIN" > /dev/null
    for i in $(seq 1 12); do
      sleep 1
      shot "running-$i"
      [ "$i" != 4 ] || talkback next
    done
    said running
    talkback off
  else
    open_native
  fi
  logged "moved, unreadable 0" 300
  see "Task from the CLI"
  no_sign_in
  network on
  tap nav-browse
  tap account-open
  tap open-settings
  tap settings-section-privacy
  tap key-recovery-new
  heard new-key-password 5
  fill key-current "$password" secret
  tap key-continue
  note_key new-key
  see 'resource-id="key-recovery-saved"' 60
  shot new-key-saved
  heard new-key-saved 4
}

# Touches on the launcher and the notification panel, at places as in inspect/at.py: "~part", "50%,40%".
at() {
  local at end=$((SECONDS + ${2:-20})) size
  size=$(device wm size | tail -1 | grep -oE '[0-9]+x[0-9]+')
  while :; do
    dump > "$OUT/ui.xml"
    at=$(python3 -I "$MOVE/../inspect/at.py" "$OUT/ui.xml" "${size%x*}" "${size#*x}" 0 0 "$1")
    [ -z "$at" ] || { echo "$at"; return 0; }
    [ "$SECONDS" -lt "$end" ] || { echo "not on the screen: $1" >&2; dump > "$OUT/ui-missing.xml"; return 1; }
    sleep 1
  done
}
touch() { # <where> [<ms held>]
  local p
  p=$(at "$1") || return 1
  # shellcheck disable=SC2086 # "x y"
  device input swipe $p $p "${2:-60}"
  sleep 2
}
# Types into the field that has the focus, again when the emulator lost keys (as smoke's `fill`).
typed() {
  local _ word sep
  for _ in 1 2 3; do
    sep=
    # A word at a time: Android drops keys that waited 10 s, which a long title does here.
    for word in $1; do
      type_text "$sep$word"
      sep=" "
    done
    see "\"$1\"" 8 > /dev/null 2>&1 && return 0
    echo "the typed text didn't arrive whole, again: $1" >&2
    device input keyevent KEYCODE_MOVE_END
    # shellcheck disable=SC2046 # one keycode per word
    for word in $1 _; do device input keyevent $(printf 'KEYCODE_DEL %.0s' $(seq 1 $((${#word} + 1)))); done
  done
  return 1
}
home() { device input keyevent KEYCODE_HOME; sleep 2; }
# The app icon's menu, on the home screen or among all apps.
icon_menu() {
  local try
  for try in 1 2 3; do
    home
    at "Ensydo" 3 > /dev/null 2>&1 || { device input swipe 540 1900 540 500 250; sleep 2; }
    # The first hold may only bring up the launcher's own hint, which covers the menu.
    touch "Ensydo" 1200 && at "$1" 5 > /dev/null && return 0
  done
  echo "the icon's menu never showed: $1" >&2
  return 1
}
# Drags a shortcut out of the icon's menu to $2 on the home screen.
pin() {
  local from to
  icon_menu "$1"
  from=$(at "$1")
  to=$(at "$2")
  # shellcheck disable=SC2086
  set -- $from $to
  local i moves="input motionevent DOWN $1 $2; sleep 1.2;"
  for i in $(seq 1 12); do moves+="input motionevent MOVE $(($1 + ($3 - $1) * i / 12)) $(($2 + ($4 - $2) * i / 12));"; done
  device "$moves sleep 1; input motionevent UP $3 $4"
  sleep 2
}
# What the launcher and the panel hold of the app, one line each, as $1.
placed() {
  device dumpsys appwidget | tr -d '\r' > "$OUT/appwidget-$1.txt"
  device dumpsys shortcut > "$OUT/shortcut-$1.txt"
  python3 -I "$MOVE/placed.py" "$OUT/appwidget-$1.txt" "$OUT/shortcut-$1.txt" "$(device settings get secure sysui_qs_tiles | tr -d '\r')" | tee "$OUT/placed-$1.txt"
}
same_places() {
  cmp "$OUT/placed-before.txt" "$OUT/placed-$1.txt" || { echo "not what was placed before ($1)" >&2; return 1; }
}

# What people have put on their home screen and into the panel is still theirs after the update,
# and works: the Today widget, the quick settings tile and two pinned shortcuts (v6FsxR3e).
case_placed() {
  fresh released
  old start-local
  old add "Only on this phone" "Water the plants today => Water the plants"
  pin "New task" "25%,35%"
  pin "Add to Inbox" "75%,35%"
  icon_menu "Widgets"
  touch "Widgets"
  touch "~Today"
  touch "~Add"
  device cmd statusbar add-tile com.ensydo.app/com.ensydo.app.QuickAddTile
  home
  shot placed-before
  placed before
  python3 -I "$MOVE/placed.py" --all "$OUT/placed-before.txt"
  network off
  # As the phone updates an app nobody stopped by hand: `update`'s force stop greys the widgets.
  device am kill "$PKG"
  adb install --no-incremental -r "$OUT/apks/native.apk"
  sleep 3
  home
  shot placed-updated
  placed updated
  same_places updated
  # Without the app being opened: as after an update that came at night.
  sleep 60
  shot placed-minute-later
  device logcat -d -s EnsydoMove EnsydoWidget
  open_native
  logged "moved, unreadable 0" 180
  see "Only on this phone"
  home
  shot placed-moved
  see "Water the plants" 30
  touch "Water the plants"
  # The task's card, not only the app.
  at "detail-more" 40 > /dev/null || { shot placed-row-opened; return 1; }
  shot placed-row-opened
  home
  touch "Done"
  sleep 3
  shot placed-ticked
  dump > "$OUT/ui.xml"
  ! grep -qF "Water the plants" "$OUT/ui.xml" || { echo "the tick didn't take the row" >&2; return 1; }
  touch "Add to Inbox"
  at "new-task-input" 60 > /dev/null || { shot placed-shortcut-inbox; return 1; }
  typed "From the Inbox shortcut"
  shot placed-shortcut-inbox
  touch "new-task-save"
  home
  at "Add to Inbox" > /dev/null
  # The shortcut's icon, not the widget's button of the same name: that has no text.
  touch "$(python3 -I "$MOVE/placed.py" --icon "$OUT/ui.xml" "New task" || echo "New task")"
  shot placed-shortcut-new
  see "What needs doing?" 20
  typed "From the shortcut"
  device input keyevent KEYCODE_ENTER
  sleep 3
  home
  device cmd statusbar expand-settings
  sleep 3
  shot placed-tile
  # By its label: the notification under it has a button of the same name.
  touch "com.android.systemui:id/tile_label"
  see "What needs doing?" 20
  typed "From the tile"
  device input keyevent KEYCODE_ENTER
  sleep 3
  open_native
  see "From the shortcut"
  see "From the tile"
  see "From the Inbox shortcut"
  shot placed-tasks
  home
  placed after
  same_places after
  # The way back leaves them too.
  device am kill "$PKG"
  adb install --no-incremental -r "$OUT/apks/undo.apk"
  sleep 5
  home
  shot placed-undone
  placed undone
  same_places undone
}

# A stretch of the screen, recorded while "$3..." runs and $2 seconds after, read by inspect/ruler.py
# (its words before the name in $1: "tap 0.5,0.9 today"). Lines go to times.txt.
timed() { # <app> <ruler's what> <where, or -> <name> <seconds> <command...>
  local app=$1 what=$2 where=$3 name=$4 hold=$5 file="$1-$4-$round"
  shift 5
  adb shell screenrecord --bit-rate 6000000 --time-limit 60 "/sdcard/$file.mp4" < /dev/null > /dev/null 2>&1 &
  local recorder=$!
  sleep 2
  "$@" > /dev/null
  sleep "$hold"
  device pkill -INT screenrecord || true
  wait "$recorder" || true
  adb pull "/sdcard/$file.mp4" "$OUT/$file.mp4" > /dev/null
  device rm "/sdcard/$file.mp4"
  [ "$where" != - ] || where=
  echo "$app $name: $(python3 -I "$MOVE/../inspect/ruler.py" "$what" "$OUT/$file.mp4" ${where:+"$where"} 2>&1)" | tee -a "$OUT/times.txt"
}
# A finger on the touch screen itself, which show_touches draws: at $1 ("0.5,0.9"), on to $2 within $3 ms.
finger() {
  local size way
  size=$(device wm size | tail -1 | grep -oE '[0-9]+x[0-9]+')
  way=$(awk -v w="${size%x*}" -v h="${size#*x}" -v a="$1" -v b="${2:-$1}" \
    'BEGIN { split(a, p, ","); split(b, q, ","); printf "%d,%d:%d,%d", p[1] * w, p[2] * h, q[1] * w, q[2] * h }')
  python3 "$MOVE/../inspect/fingers.py" "${size%x*}" "${size#*x}" "${3:-60}" "$way"
}
flicks() { for _ in 1 2 3; do finger 0.5,0.75 0.5,0.3 150; sleep 0.9; done; }
# Where the next tap goes, in either app; it gets there first (a menu open, a field there).
spot() { # <app> <what>
  local size at view
  size=$(device wm size | tail -1 | grep -oE '[0-9]+x[0-9]+')
  if [ "$1" = old ]; then
    at=$(old at "$2" | tail -1) || return 1
    # It answers in shares of its page, which leaves out the bars at the top and the bottom.
    dump > "$OUT/ui.xml"
    view=$(grep -oE 'class="android.webkit.WebView"[^>]*bounds="[^"]+"' "$OUT/ui.xml" | head -1 | grep -oE '[0-9]+' | tail -4 | tr '\n' ' ')
    awk -v p="$at" -v v="$view" -v w="${size%x*}" -v h="${size#*x}" \
      'BEGIN { split(p, q, ","); split(v, b, " "); printf "%.4f,%.4f\n", (b[1] + q[1] * (b[3] - b[1])) / w, (b[2] + q[2] * (b[4] - b[2])) / h }'
    return
  fi
  case $2 in
    Today) at=$(at nav-slot-1) ;;
    tick) at=$(at "$(dump > "$OUT/ui.xml"; grep -oE 'resource-id="check-[0-9a-f-]+"' "$OUT/ui.xml" | sed -n 's/.*"\(.*\)"/\1/;2p')") ;;
    search) tap nav-search && sleep 1 && at=$(at search-field) ;;
    *) tap nav-browse && sleep 1.5 && at=$(at "~$2") ;;
  esac || return 1
  awk -v p="$at" -v w="${size%x*}" -v h="${size#*x}" 'BEGIN { split(p, q, " "); printf "%.4f,%.4f\n", q[1] / w, q[2] / h }'
}
launch() { device am start -n "$(device cmd package resolve-activity --brief "$PKG" | tail -1 | tr -d '\r')"; }
# One app, a day's doings on the large account: starts, places, the biggest list, a tick, search; three rounds.
measured() { # <app>
  local app=$1 place where
  for round in 1 2 3; do
    device input keyevent KEYCODE_HOME
    sleep 2
    device am force-stop "$PKG"
    sleep 1
    timed "$app" change - start 12 launch
    [ "$round" != 1 ] || shot "$app-start"
    for place in Today Upcoming "Load 5000"; do
      where=$(spot "$app" "$place")
      sleep 1.5
      timed "$app" tap "$where" "${place// /-}" 4 finger "$where"
      [ "$round" != 1 ] || shot "$app-${place// /-}"
    done
    where=$(spot "$app" tick)
    sleep 1.5
    timed "$app" tap "$where" tick 4 finger "$where"
    timed "$app" scroll - scroll 2 flicks
    where=$(spot "$app" search)
    finger "$where"
    sleep 2
    timed "$app" change - search 4 device input text invoice
    [ "$round" != 1 ] || shot "$app-search"
    echo "$app memory: $(memory)" | tee -a "$OUT/times.txt"
    # Ended in the background, as Android does, with a list open.
    kill_app
    sleep 1
    timed "$app" change - reopened 12 launch
    [ "$round" != 1 ] || shot "$app-reopened"
  done
}
# The large, long-used account (inspect/seed.sh `heavy`) in the old app and then in this one, on the same
# emulator with the same ruler: times.txt. Both without a network, after everything was fetched.
case_heavy() {
  local began
  new_account
  heavy
  "${cli[@]}" add "Task from the CLI"
  fresh released
  for scale in window_animation_scale transition_animation_scale animator_duration_scale; do device settings put global "$scale" 1; done
  device settings put system show_touches 1
  began=$SECONDS
  old sign-in "$email"
  echo "old signed in: $((SECONDS - began)) s" | tee -a "$OUT/times.txt"
  old settle
  measured old
  network off
  update
  began=$SECONDS
  open_native
  logged "moved, unreadable 0" 300
  echo "new moved: $((SECONDS - began)) s" | tee -a "$OUT/times.txt"
  # Where the old one was.
  see "Load 5000"
  no_sign_in
  compile
  open_native
  sleep 15
  measured new
}

# The window as other phones have it: a tablet, an unfolded foldable, a phone on its side, half a phone
# (what a split screen leaves; not a real one). In dp; "side" turns the phone, "phone" is the phone upright.
window() {
  local dpi
  dpi=$(device wm density | tail -1 | grep -oE '[0-9]+')
  device wm size reset
  device settings put system accelerometer_rotation 0
  device cmd window user-rotation lock "$([ "$1" = side ] && echo 1 || echo 0)"
  case $1 in
    tablet) device wm size "$((1280 * dpi / 160))x$((800 * dpi / 160))" ;;
    fold) device wm size "$((841 * dpi / 160))x$((701 * dpi / 160))" ;;
    split) device wm size "$((411 * dpi / 160))x$((430 * dpi / 160))" ;;
  esac
  sleep 4
}
# The same screens as old-app.ts's `looks`, in this app.
native_looks() {
  local name=$1 view
  # Whatever was open before: back to the Inbox.
  device am force-stop "$PKG"
  open_native
  sleep 6
  tap nav-slot-0 || return 1
  sleep 2
  shot "new-$name-inbox"
  tap "Call the dentist" || return 1
  sleep 2
  shot "new-$name-card"
  device input keyevent BACK
  sleep 1
  tap nav-browse || return 1
  sleep 1
  tap Upcoming || return 1
  sleep 2
  shot "new-$name-upcoming"
  tap "Write the launch announcement" || return 1
  sleep 2
  shot "new-$name-notes"
  device input keyevent BACK
  sleep 1
  tap nav-slot-1 || return 1
  sleep 2
  shot "new-$name-today"
  tap nav-browse || return 1
  sleep 1
  tap browse-calendar || return 1
  sleep 2
  shot "new-$name-calendar"
  tap nav-browse || return 1
  sleep 1
  tap account-open || return 1
  sleep 1
  tap open-settings || return 1
  sleep 2
  shot "new-$name-settings"
}
# Both apps on the same account in windows wider or lower than a phone's: old-*.png beside new-*.png.
# One that fails doesn't stop the others.
case_wide() {
  local name missed=()
  new_account
  INSPECT="$MOVE/../inspect" seed > "$OUT/seed.log" 2>&1
  "${cli[@]}" add "Task from the CLI"
  fresh released
  old sign-in "$email"
  old settle
  for name in phone side split fold tablet; do
    window "$name"
    old looks "$name" || missed+=("old-$name")
  done
  window phone
  update
  open_native
  logged "moved, unreadable 0" 180
  see "Task from the CLI"
  for name in phone side split fold tablet; do
    window "$name"
    native_looks "$name" || missed+=("new-$name")
  done
  window phone
  [ "${#missed[@]}" -eq 0 ] || { echo "not all of: ${missed[*]}" >&2; return 1; }
}

boot_emulator
as_root
adb shell svc power stayon true
# The screen's dump stays off the disk, which case_full fills.
adb shell "mkdir -p /data/local/tmp/ui && mount -t tmpfs tmpfs /data/local/tmp/ui"
dump() { adb shell uiautomator dump /data/local/tmp/ui/ui.xml > /dev/null 2>&1 && adb shell cat /data/local/tmp/ui/ui.xml || true; }
# The emulator's launcher stops answering on a slow runner, and Android's dialog about it covers the app.
adb shell settings put global hide_error_dialogs 1
for scale in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$scale" 0
done
# No on-screen keyboard: typed keys then go straight into the field. On a busy runner Google's keyboard
# gave up on the app's answers and dropped letters ("http://loca", run 51900457536).
# Its whole package: Android turns a system keyboard that was only switched off back on when none is left.
keyboard=$(device settings get secure default_input_method | tr -d '\r')
if [[ $keyboard == */* ]]; then
  device pm disable-user --user 0 "${keyboard%%/*}"
  sleep 2
fi
echo "keyboards left: $(device ime list -s | tr -d '\r' | paste -sd' ')"
if device ime list -s | grep -qF "${keyboard%%/*}/"; then
  echo "the on-screen keyboard is still on: $keyboard" >&2
  exit 1
fi
measure
trap 'adb emu kill > /dev/null 2>&1 || true' EXIT

failed=()
for name in ${MOVE_CASES:-account undo local oldest killed logout nobody lostkey join full left unsaved placed copy again again-local again-other}; do
  look=
  [[ $name != look:* ]] || look=1
  name=${name#look:}
  running=$name
  echo "::group::$name"
  # Not `if (…)`: that would switch `set -e` off inside.
  set +e
  (set -euo pipefail; "case_$name")
  code=$?
  set -e
  [ -z "$look" ] || undressed || true
  keep_log
  # Neither the tasks nor the session may be in the log.
  # (Not `grep -q`: it stops at the first hit, and pipefail then takes the cut-off app_log for "none".)
  if app_log "$name" | grep -E "Not synced yet|Only on this phone|Made in the new app|Made after going back|ks1:|lk1:" > /dev/null; then
    echo "the log has content in it" >&2
    code=1
  fi
  if app_log "$name" | grep -Ff "$OUT/apks/secrets" > /dev/null; then
    echo "the log has a password, a key or a link's token in it" >&2
    code=1
  fi
  if [ "$code" -ne 0 ]; then
    failed+=("$name")
    shot "$name-failed" || true
    dump > "$OUT/$name-failed.xml"
    python3 "$SMOKE/uitexts.py" "$OUT/$name-failed.xml" || true
    # A crash of the app's is an error's line; the rest of AndroidRuntime's are each dump of the screen.
    grep -E " [VDIWE] Ensydo[A-Za-z]* *:| E AndroidRuntime" "$OUT/logcat-$name.txt" | tail -60 || true
  fi
  echo "::endgroup::"
  echo "$name: $([ "$code" -eq 0 ] && echo passed || echo FAILED)"
done
[ "${#failed[@]}" -eq 0 ] || { echo "failed: ${failed[*]}" >&2; exit 1; }
echo "move: passed"
