#!/usr/bin/env bash
# The switch on a real Android (CI: native-inspect.yml, `what: move`): installs released APKs of the
# Capacitor app, fills them (old-app.ts), updates them to the native app built as com.ensydo.app and
# checks that nothing is lost and nobody has to sign in again (s0w7UGSM).
#   apps/android/native/move/move.sh <native apk> <out dir> <old apk> [<older apk>]
# Env: smoke.sh's (SMOKE_CLI, SMOKE_HOST_SERVER, SMOKE_APP_SERVER), MOVE_CASES (which, default all),
# INSPECT_TASKS (the large account's tasks, default 3000), MOVE_ANDROID (the phone's Android as an API
# level, default 36; 26 is the oldest the native app runs on; 28-small: on a phone of 360 by 640 dp).
# The APKs are signed anew with one throwaway key: the released ones carry the release key, and an
# update needs both signed the same. The cases go on after one that failed; the run is red then.
set -euo pipefail
MOVE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
OUT=$2
mkdir -p "$OUT/apks"
OUT=$(cd "$OUT" && pwd)
export OUT SMOKE_APP_ID=com.ensydo.app
ANDROID=${MOVE_ANDROID:-36}
[[ $ANDROID != *-small ]] || export SMOKE_DEVICE=small_phone
ANDROID=${ANDROID%-small}
API=${ANDROID%%.*}
# The Capacitor app wants WebView 125 or newer, as phones have that update theirs; android-35's image
# still has 124, where it only asks for an update. Below 36 it's therefore Android without Google's
# apps: that one takes Android's own WebView 128 (`webview`).
if [ "$API" -ge 36 ]; then IMAGE_KIND=google_apis; else IMAGE_KIND=default; fi
export SMOKE_IMAGE="system-images;android-$ANDROID;$IMAGE_KIND;x86_64"
# With swiftshader_indirect the emulator crashes when the WebView first draws there (dev/android-smoke.sh uses this too).
export SMOKE_GPU=swangle_indirect
# shellcheck source=../smoke/lib.sh
. "$MOVE/../smoke/lib.sh"
# shellcheck source=../inspect/seed.sh
. "$MOVE/../inspect/seed.sh"
RELEASED=$3
OLDEST=${4:-$3}
MAIN="$PKG/com.ensydo.nativeapp.MainActivity"

keytool -genkeypair -keystore "$OUT/apks/key" -storepass android -keypass android -alias move \
  -keyalg RSA -keysize 2048 -validity 30 -dname CN=test 2> /dev/null
signer=$(find "$SDK/build-tools" -name apksigner | sort -V | tail -1)
sign() { "$signer" sign --ks "$OUT/apks/key" --ks-pass pass:android --out "$OUT/apks/$2.apk" "$1"; }
sign "$1" native
sign "$RELEASED" released
sign "$OLDEST" oldest
# The way back (docs/native-switch.md): the Capacitor app in a later release, so numbered above the
# native build (native-app.yml's `successor`). Android refuses a lower number.
python3 "$MOVE/version-code.py" "$RELEASED" "$OUT/apks/undo-unaligned.apk" 2000000001
"$(dirname "$signer")/zipalign" -f 4 "$OUT/apks/undo-unaligned.apk" "$OUT/apks/undo-unsigned.apk"
sign "$OUT/apks/undo-unsigned.apk" undo
rm "$OUT/apks/undo-unaligned.apk" "$OUT/apks/undo-unsigned.apk"

# Updates the emulator's WebView, as Play does on a phone: the newest Android has published as an APK
# (Android 8 and up). Signed with Android's public test key, as the WebView in these images is.
webview() {
  local at=https://android.googlesource.com/platform apk="$OUT/apks/webview" version
  fetch() { # <address> <file> <sha256>
    curl -fsS --retry 5 --retry-all-errors --max-time 300 -o "$2.txt" "$1?format=TEXT"
    base64 -d "$2.txt" > "$2"
    rm "$2.txt"
    echo "$3  $2" | sha256sum -c -
  }
  fetch "$at/external/chromium-webview/+/27ac2bdb9a1a4e55dc65bb6cdc752dbfdea3b9f4/128.0.6613.88/x86_64/webview.apk" \
    "$apk-128.apk" deb1987501d40c4c326697be8fdd7733abdf2e0ab7fb6e028205b0ff786876e5
  fetch "$at/build/+/045a3d6a3e359633a14853a5a5e1e4f2a11cbdae/target/product/security/testkey.pk8" "$apk.pk8" 495675d32e89a149d5abe191f4e9c0e218b9068714e9b53a7c91e164a0741a23
  fetch "$at/build/+/045a3d6a3e359633a14853a5a5e1e4f2a11cbdae/target/product/security/testkey.x509.pem" "$apk.pem" a4384ba815b9499a5ce349b4e33c1755278873fe2eac150a068823f526e6dbde
  # Android 8's image takes it only under the name it has on phones.
  python3 -I "$MOVE/webview-apk.py" "$apk-128.apk" "$apk-new.apk" $([ "$API" -ge 28 ] || echo com.google.android.webview)
  "$(dirname "$signer")/zipalign" -p -f 4 "$apk-new.apk" "$apk-aligned.apk"
  "$signer" sign --key "$apk.pk8" --cert "$apk.pem" --out "$apk.apk" "$apk-aligned.apk"
  adb install --no-incremental -r "$apk.apk"
  rm "$apk"*.apk
  # There may be none for a moment while Android takes the new one.
  for _ in $(seq 1 30); do
    # Without -m1: it would close the pipe on the device's side.
    version=$(device dumpsys webviewupdate | grep "Current WebView package" || true)
    [[ $version != *128.0.6613.88* ]] || { echo "$version"; return 0; }
    sleep 2
  done
  echo "the new WebView isn't in use:" >&2
  device dumpsys webviewupdate >&2
  return 1
}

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
  # Not once the native app was there: what's wrong then may be its doing, and isn't tried again.
  [ "$code" -eq 0 ] || [ -e "$OUT/updated" ] || : > "$OUT/old-app-gave-up"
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
  # Emptied for sure: an older case's lines would pass for this one's. Android 8 often fails to at first.
  local _
  for _ in $(seq 1 10); do
    ! adb logcat -c || return 0
    sleep 1
  done
  return 1
}
update() {
  : > "$OUT/updated"
  device am force-stop "$PKG"
  adb install --no-incremental -r "$OUT/apks/native.apk"
}
undo() {
  device am force-stop "$PKG"
  adb install --no-incremental -r "$OUT/apks/undo.apk"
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
# The screen in ui.xml for a check that something is not on it: one that couldn't be read is no answer.
read_screen() {
  for _ in 1 2 3 4 5; do
    dump > "$OUT/ui.xml"
    [ ! -s "$OUT/ui.xml" ] || return 0
    sleep 1
  done
  echo "the screen couldn't be read" >&2
  return 1
}
no_sign_in() {
  read_screen || return 1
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
  see 'resource-id="lost-login-0"' 120
  shot lostkey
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
  device rm /data/local/tmp/fill
  tap move-in-retry
  see "Only on this phone" 120
  shot full-then-moved
}

# Touches on the launcher and the notification panel, at places as in inspect/at.py: "~part", "50%,40%".
at() {
  local at end=$((SECONDS + ${2:-20})) size
  size=$(device wm size | tail -1 | grep -oE '[0-9]+x[0-9]+')
  while :; do
    dump > "$OUT/ui.xml"
    at=$(python3 -I "$MOVE/../inspect/at.py" "$OUT/ui.xml" "${size%x*}" "${size#*x}" 0 0 "$1")
    [ -z "$at" ] || { echo "$at"; return 0; }
    [ "$SECONDS" -lt "$end" ] || { echo "not on the screen: $1" >&2; busy; dump > "$OUT/ui-missing.xml"; return 1; }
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
swipe_up() { # <ms>
  local size x y
  size=$(device wm size | tail -1 | grep -oE '[0-9]+x[0-9]+')
  x=${size%x*} y=${size#*x}
  device input swipe $((x / 2)) $((y * 79 / 100)) $((x / 2)) $((y * 21 / 100)) "$1"
}
# Holds $1 and drags it to $2.
drag() {
  local from to
  from=$(at "$1") || return 1
  to=$(at "$2") || return 1
  # shellcheck disable=SC2086
  set -- $from $to
  if [ "$API" -lt 30 ]; then
    device input draganddrop "$@" 3000
  else
    local i moves="input motionevent DOWN $1 $2; sleep 1.2;"
    for i in $(seq 1 12); do moves+="input motionevent MOVE $(($1 + ($3 - $1) * i / 12)) $(($2 + ($4 - $2) * i / 12));"; done
    device "$moves sleep 1; input motionevent UP $3 $4"
  fi
  sleep 2
}
# The app icon's menu, on the home screen or among all apps.
icon_menu() {
  local try group
  for try in 250 1500 3000; do
    home
    # A slower swipe each time: where a frame takes seconds, a quick one snaps back.
    at "Ensydo" 3 > /dev/null 2>&1 || { swipe_up "$try"; sleep 2; }
    # The first hold may only bring up the launcher's own hint, which covers the menu.
    touch "Ensydo" 1200 || continue
    at "$1" 5 > /dev/null && return 0
    # Android 17 shows either the app's own entries or the launcher's, the others folded away.
    for group in "Shortcuts" "Actions"; do
      at "$group" 1 > /dev/null 2>&1 && touch "$group" && at "$1" 5 > /dev/null && return 0
    done
  done
  echo "the icon's menu never showed: $1" >&2
  return 1
}
# Drags a shortcut out of the icon's menu to $2 on the home screen.
pin() {
  icon_menu "$1"
  drag "$1" "$2"
}
# Puts the Today widget on the home screen.
place_widget() {
  local _ held to
  for _ in 1 2 3; do
    icon_menu "Widgets" && touch "Widgets" || continue
    # Newer launchers have a button for it, the others want it dragged out: by its picture where
    # that can be found, as its name can lie below the screen's edge.
    if [ "$API" -ge 35 ]; then
      touch "~Today" && touch "~Add" || continue
    else
      held="com.android.launcher3:id/widget_preview_container" to="50%,60%"
      if ! at "$held" 4 > /dev/null 2>&1; then
        # Android 8: between the shortcuts and the row of apps at the bottom are just the two rows it needs.
        held="com.android.launcher3:id/widget_preview" to="50%,51%"
        at "$held" 4 > /dev/null 2>&1 || held="~Today"
      fi
      drag "$held" "$to" || continue
    fi
    # Read to the end: `grep -q` would close the pipe on `placed`.
    placed widget | grep "^widget " > /dev/null && return 0
    echo "the widget isn't on the home screen, again" >&2
  done
  return 1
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

# Writes a task into the field that just opened with the focus, and adds it.
written() { # <the field> <title> <screenshot>
  local word sep=
  if [ "$API" -ge 29 ]; then
    at "$1" 60 > /dev/null || { shot "$3"; return 1; }
    typed "$2" || return 1
    shot "$3"
  else
    # Before Android 10 the blinking cursor counts as a change of the screen, and uiautomator reads only
    # one that's still. So it's typed unseen, once the right screen is in front; the caller looks for the
    # task itself.
    local activity=QuickAddActivity end=$((SECONDS + 60))
    [ "$1" != new-task-input ] || activity=MainActivity
    until device dumpsys window | grep "mFocusedApp=.*$PKG/[A-Za-z.]*\.$activity" > /dev/null; do
      [ "$SECONDS" -lt "$end" ] || { echo "$activity never opened" >&2; device dumpsys window | grep mFocusedApp >&2; shot "$3"; return 1; }
      sleep 1
    done
    sleep 8
    for word in $2; do
      type_text "$sep$word"
      sep=" "
    done
    sleep 2
    shot "$3"
  fi
  device input keyevent KEYCODE_ENTER
  sleep 3
}
# What people have put on their home screen and into the panel is still theirs after the update,
# and works: the Today widget, the quick settings tile and two pinned shortcuts (v6FsxR3e).
case_placed() {
  fresh released
  old start-local
  old add "Only on this phone" "Water the plants today => Water the plants"
  pin "New task" "25%,35%"
  pin "Add to Inbox" "75%,35%"
  place_widget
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
  read_screen || return 1
  ! grep -qF "Water the plants" "$OUT/ui.xml" || { echo "the tick didn't take the row" >&2; return 1; }
  touch "Add to Inbox"
  written "new-task-input" "From the Inbox shortcut" placed-shortcut-inbox
  home
  at "Add to Inbox" > /dev/null
  # The shortcut's icon, not the widget's button of the same name: that has no text.
  touch "$(python3 -I "$MOVE/placed.py" --icon "$OUT/ui.xml" "New task" || echo "New task")"
  written "What needs doing?" "From the shortcut" placed-shortcut-new
  home
  device cmd statusbar expand-settings
  sleep 3
  shot placed-tile
  # By its label: the notification under it has a button of the same name. Android 17's small tile has
  # no label, and its panel no notifications.
  if at "com.android.systemui:id/tile_label" 5 > /dev/null 2>&1; then
    touch "com.android.systemui:id/tile_label"
  else
    touch "New task"
  fi
  written "What needs doing?" "From the tile" placed-tile-new
  open_native
  see "From the shortcut"
  see "From the tile"
  see "From the Inbox shortcut"
  # In the list, not still on an open card.
  read_screen || return 1
  ! grep -qF 'resource-id="new-task-input"' "$OUT/ui.xml" || { echo "the new task's card is still open" >&2; return 1; }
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

boot_emulator
as_root
adb shell svc power stayon true
# The screen's dump stays off the disk, which case_full fills.
adb shell "mkdir -p /data/local/tmp/ui && mount -t tmpfs tmpfs /data/local/tmp/ui"
# Never the one before it: uiautomator says it's fine when it wrote none, as the screen kept changing.
dump() { adb shell "cd /data/local/tmp/ui && rm -f ui.xml && uiautomator dump /data/local/tmp/ui/ui.xml > /dev/null 2>&1; cat ui.xml 2> /dev/null" || true; }
# What keeps the screen changing, when it can't be read for that.
busy() {
  [ ! -s "$OUT/ui.xml" ] || return 0
  echo "the screen couldn't be read: see busy-*.txt" >&2
  timeout 8 adb shell uiautomator events > "$OUT/busy-events.txt" 2>&1 || true
  device top -b -n 2 -d 3 > "$OUT/busy-top.txt" 2>&1 || true
}
# The emulator's launcher stops answering on a slow runner, and Android's dialog about it covers the app.
adb shell settings put global hide_error_dialogs 1
# Android 8 shows it all the same, and its check of apps' links crashes without Google's servers.
[ "$API" -ge 28 ] || device pm disable-user --user 0 com.android.statementservice
# The launcher's blur takes the emulator two seconds a frame.
adb shell settings put global disable_window_blurs 1
for scale in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$scale" 0
done
# No on-screen keyboard: typed keys then go straight into the field. On a busy runner Google's keyboard
# gave up on the app's answers and dropped letters ("http://loca", run 51900457536).
# Its whole package: Android turns a system keyboard that was only switched off back on when none is left.
# Google's speech input too, which takes over next: Android 17 lays it over the app.
none=0
for _ in $(seq 1 20); do
  keyboard=$(device ime list -s | tr -d '\r' | head -1)
  # Twice in a row: Android may be about to switch on the next one.
  if [ -z "$keyboard" ]; then
    none=$((none + 1))
    [ "$none" -lt 2 ] || break
  else
    none=0
    device pm disable-user --user 0 "${keyboard%%/*}"
  fi
  sleep 2
done
[ "$none" -ge 2 ] || { echo "an on-screen keyboard is still on: $keyboard" >&2; exit 1; }
trap 'adb emu kill > /dev/null 2>&1 || true' EXIT
[ "$API" -ge 36 ] || webview
device df -h /data

failed=() ran=0
for name in ${MOVE_CASES:-account undo local oldest killed logout nobody lostkey join full left unsaved placed}; do
  # Android 12's Keystore is the first that keeps its keys where `lose_key` can take one away.
  if [ "$API" -lt 31 ] && [[ $name == lostkey || $name == join ]]; then
    echo "$name: not on this Android"
    continue
  fi
  ran=$((ran + 1))
  echo "::group::$name"
  for try in 1 2 3; do
    rm -f "$OUT/old-app-gave-up" "$OUT/updated"
    # Not `if (…)`: that would switch `set -e` off inside.
    set +e
    (set -euo pipefail; "case_$name")
    code=$?
    set -e
    device logcat -d -b main,system,crash > "$OUT/logcat-$name.txt" || true
    # The WebView itself can crash on these images (Android 11), and takes the old app with it: from the start again.
    # Only when it was the old app that a step gave up on, before the update: a failure of the native one stays one.
    [ "$code" -ne 0 ] && [ "$try" -lt 3 ] && [ -e "$OUT/old-app-gave-up" ] &&
      grep -q "crash wasn't handled by all associated  *webviews" "$OUT/logcat-$name.txt" || break
    echo "::warning::$name: the emulator's WebView crashed under the old app, from the start again"
    cp "$OUT/logcat-$name.txt" "$OUT/logcat-$name-webview-$try.txt"
    network on
  done
  # Neither the tasks nor the session may be in the log.
  if [ ! -s "$OUT/logcat-$name.txt" ]; then
    echo "the log couldn't be read" >&2
    code=1
  fi
  # Not `grep -q`: it would close the pipe on the first grep, and with pipefail a find would count as none.
  if grep -hE " Ensydo[A-Za-z]* *:" "$OUT/logcat-$name"*.txt | grep -E "Not synced yet|Only on this phone|ks1:|lk1:" > /dev/null; then
    echo "the log has content in it" >&2
    code=1
  fi
  if [ "$code" -ne 0 ]; then
    failed+=("$name")
    shot "$name-failed" || true
    dump > "$OUT/$name-failed.xml"
    python3 "$SMOKE/uitexts.py" "$OUT/$name-failed.xml" || true
    grep -E " [VDIWE] Ensydo[A-Za-z]* *:|AndroidRuntime" "$OUT/logcat-$name.txt" | tail -60 || true
  fi
  echo "::endgroup::"
  echo "$name: $([ "$code" -eq 0 ] && echo passed || echo FAILED)"
done
[ "${#failed[@]}" -eq 0 ] || { echo "failed: ${failed[*]}" >&2; exit 1; }
[ "$ran" -gt 0 ] || { echo "none of these cases runs on this Android" >&2; exit 1; }
echo "move: passed"
