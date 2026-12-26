#!/usr/bin/env bash
# Runs the real watch app (its debug APK) on Wear OS emulators, without a phone: does it start, show
# the phone's view (put in by TestHooks), tick, open a task, add one with the keyboard, keep
# all that over a restart of the app and of the watch, and does the tile show the count? On a round
# watch and a square one. What waits for the phone is read from the app's own store (Outbox.kt).
# native-inspect.yml runs it on GitHub (what: watch):
#   apps/android/native/inspect/run --what watch --out <folder>
#   apps/android/android/wear/dev/check.sh <out dir> <wear-debug.apk>
# WEAR_DEVICES: the avdmanager devices.
set -euo pipefail
WEAR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$1
APK=$2
OUT=$ROOT
mkdir -p "$OUT"
export SMOKE_APP_ID=com.ensydo.app SMOKE_CLI=none SMOKE_HOST_SERVER=none SMOKE_APP_SERVER=none
export SMOKE_IMAGE=${WEAR_IMAGE:-"system-images;android-34;android-wear;x86_64"}
# shellcheck source=../../../native/smoke/lib.sh
. "$WEAR/../../../native/smoke/lib.sh"
failed=0
ok() { echo "ok      $device: $1" | tee -a "$ROOT/log.txt"; }
miss() {
  echo "MISSED  $device: $1" | tee -a "$ROOT/log.txt"
  failed=1
  shot "missed-$((++misses))" || true
  dump > "$OUT/missed-$misses.xml"
}
# check <what> <command…>: goes on when it's missed, so one run says everything.
check() {
  local what=$1
  shift
  if "$@"; then ok "$what"; else miss "$what"; fi
}
gone() {
  local _
  for _ in $(seq 10); do
    dump > "$OUT/ui.xml"
    grep -q "<node" "$OUT/ui.xml" && ! grep -qF "$1" "$OUT/ui.xml" && return 0
    sleep 1
  done
  return 1
}
# What waits for the phone: the outbox has <what> (JSON in the preferences' XML, its quotes escaped).
waits() {
  local _
  for _ in $(seq 10); do
    device run-as "$PKG" cat shared_prefs/ensydo-wear.xml 2> /dev/null | sed 's/&quot;/"/g' > "$OUT/store.txt" || true
    grep '"outbox"' "$OUT/store.txt" | grep -qF "$1" && return 0
    sleep 1
  done
  return 1
}
hook() { device am broadcast -n "$PKG/com.ensydo.wear.TestHooks" -a "com.ensydo.wear.$1" > /dev/null; }
view() {
  local today
  today=$(device date +%F | tr -d '\r')
  sed -e "s/DAY+1/$(date -d "$today +1 day" +%F)/; s/DAY+2/$(date -d "$today +2 day" +%F)/; s/DAY+3/$(date -d "$today +3 day" +%F)/" \
    "$WEAR/demo-view.en.json" > "$OUT/view.json"
  adb shell run-as "$PKG" sh -c "'mkdir -p files && cat > files/test-view.json'" < "$OUT/view.json"
  hook TEST_VIEW
}
# Half a minute after its start a watch on the charger shows that over whatever is open: wait for it,
# then take the watch off the charger. Its screen stays on.
settle() {
  local _
  device settings put system screen_off_timeout 1800000
  for _ in $(seq 60); do
    [ "$(adb logcat -d | grep -c "Displayed .*ChargingActivity")" -gt 0 ] && break
    sleep 1
  done
  device dumpsys battery unplug
  sleep 5
  device input keyevent KEYCODE_HOME
  sleep 2
}
in_front() { [ "$(device dumpsys activity activities | grep -c "ResumedActivity.*$PKG/com.ensydo.wear.MainActivity")" -gt 0 ]; }
# A watch that just booted shows "Starting…" for minutes, and its own start (or a Home on its way)
# may come over the app once more: it counts when the app is still in front 5 s later.
launch() {
  local _
  device input keyevent KEYCODE_WAKEUP
  for _ in $(seq 60); do
    if in_front; then
      sleep 5
      in_front && return 0
    fi
    device am start -n "$PKG/com.ensydo.wear.MainActivity" > /dev/null 2>&1 || true
    sleep 2
  done
  return 1
}
swipe() { # left | right
  local w h from=85 to=15
  [ "$1" = left ] || { from=15 to=85; }
  read -r w h <<< "$(device wm size | tr -d '\r' | sed -n 's/.*: \([0-9]*\)x\([0-9]*\)/\1 \2/p' | tail -1)"
  device input swipe $((w * from / 100)) $((h / 2)) $((w * to / 100)) $((h / 2)) 200
  sleep 2
}
# The title, not its box: the box's words are its content-desc (uifind takes the first of both).
open_task() {
  local at
  dump > "$OUT/ui.xml"
  at=$(grep -oE '<node [^>]*>' "$OUT/ui.xml" | grep -F "text=\"$1\"" | head -1 |
    sed -n 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/p' | awk '{ print int(($1 + $3) / 2), int(($2 + $4) / 2) }')
  # shellcheck disable=SC2086 # "x y"
  [ -n "$at" ] && device input tap $at
}
# No crash so far. The log is empty after a restart of the watch, so it's asked before it, too.
no_crash() {
  adb logcat -d > "$OUT/logcat-$1.txt" && adb logcat -d -b crash > "$OUT/crash-$1.txt" || return 1
  ! grep -F "$PKG" "$OUT/crash-$1.txt"
}

run() {
  adb install -r "$APK"
  settle
  adb logcat -c || true
  check "starts" launch
  check "without a phone it says to open Ensydo there" see "Open Ensydo on your phone" 60
  shot no-phone
  view
  check "Today shows the phone's tasks" see "Book a table for Friday" 20
  sleep 2
  shot today
  swipe right
  shot inbox
  swipe left
  swipe left
  check "Upcoming shows the next days" see "Dentist" 15
  shot upcoming
  swipe right

  open_task "Book a table for Friday" || miss "taps a task's title"
  check "a task opens" gone "Fix the bug"
  check "with its title" see "Book a table for Friday" 10
  shot details
  device input keyevent KEYCODE_BACK
  check "Back leads to the list" see "Fix the bug" 10

  # Undo itself isn't tapped: it's there for 6 s, and reading the screen can take longer than that.
  check "a tick" tap "Book a table for Friday"
  sleep 1
  shot ticked
  check "the ticked task leaves Today" gone "Book a table for Friday"
  check "and waits for the phone" waits '"id":"table"'
  # Leaving the app ends Undo's time: the tick goes at once. The app is ended before the 6 s are over,
  # so nothing but leaving can have saved it.
  tap "Yoga" || miss "ticks Yoga"
  sleep 0.5
  device input keyevent KEYCODE_HOME
  sleep 1.5
  device am force-stop "$PKG"
  check "a tick right before leaving the app isn't lost" waits '"id":"yoga"'
  shot home
  launch || true

  check "the + offers Speak or Type" tap "New task"
  see "Speak" 10 || miss "Speak"
  shot choose
  tap "Type" || miss "Type"
  sleep 4
  type_text "Buy oat milk"
  sleep 1
  shot typing
  device input keyevent KEYCODE_ENTER
  sleep 0.5
  shot added
  check "a typed task waits for the phone, dated today" waits '"title":"Buy oat milk"'
  check "with Today's date" waits "\"start\":\"$(device date +%F | tr -d '\r')\""

  device am force-stop "$PKG"
  launch || true
  check "after a restart Today is there" see "Write the quarterly report" 20
  check "without the ticked task" gone "Book a table for Friday"
  check "and the new task still waits" waits '"title":"Buy oat milk"'

  device am broadcast -a com.google.android.wearable.app.DEBUG_SURFACE --es operation add-tile \
    --ecn component "$PKG/com.ensydo.wear.TodayTile" | tee "$OUT/tile.txt"
  device am broadcast -a com.google.android.wearable.app.DEBUG_SYSUI --es operation show-tile --ei index 0 >> "$OUT/tile.txt"
  sleep 6
  shot tile
  # 5 tasks in the view, two of them ticked.
  check "the tile counts what's left today" see 'text="3"' 10
  check "the tile's + opens the choice" tap "New task"
  check "of Speak or Type" see "Speak" 20

  check "nothing crashed" no_crash before-restart
  adb reboot
  sleep 10
  timeout 120 adb wait-for-device
  booted_again || miss "the watch starts again"
  settle
  check "after the watch's restart it starts" launch
  check "with Today, without the phone" see "Write the quarterly report" 30
  check "and what waits for the phone" waits '"title":"Buy oat milk"'
  shot restarted
  check "nothing crashed since" no_crash after-restart
}

booted_again() {
  local _
  for _ in $(seq 150); do
    [ "$(device getprop sys.boot_completed 2> /dev/null | tr -d '\r')" = 1 ] && return 0
    sleep 2
  done
  return 1
}

for device in ${WEAR_DEVICES:-wearos_large_round wearos_square}; do
  OUT=$ROOT/$device
  mkdir -p "$OUT"
  misses=0
  export SMOKE_DEVICE=$device
  boot_emulator
  run
  adb emu kill > /dev/null || true
  # The next one boots only once this one is gone.
  for _ in $(seq 60); do pgrep -f "avd smoke" > /dev/null || break; sleep 1; done
done
exit "$failed"
