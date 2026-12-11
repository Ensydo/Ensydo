#!/usr/bin/env bash
# Google Play's Wear OS screenshots (apps/android/store/pictures.md, cr66aKDC): the real watch app
# (the debug APK) on a running round Wear OS emulator, fed the demo views next to this script
# through TestHooks, as the site's hero shots (marketing-shots.sh). Play wants them square (1:1),
# showing only the app: the emulator's whole screen as it is (black outside the round display), no
# mask, no frame, no caption. English and German.
#
#   ANDROID_SERIAL=emulator-5612 apps/android/android/wear/dev/play-shots.sh <out dir> [wear-debug.apk]
#
# Writes <out dir>/<scene>.<lang>.png for the scenes today, add, upcoming, tick and tile (pictures.ts
# puts them in the listing's order). `pnpm pictures --wear` in apps/android starts it; the AVD is
# described there (pictures.md, "Wear OS").
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=${1:?the output directory}
apk=${2:-$here/../build/outputs/apk/debug/wear-debug.apk}
: "${ANDROID_SERIAL:?set ANDROID_SERIAL to the watch emulator}"
pkg=com.ensydo.app
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

sh() { adb shell "$@" | tr -d '\r'; }

# The demo's moment (apps/web/e2e-marketing: Tue 2026-11-10, 9:41), where the image allows root:
# set again for each language, so both say 9:41.
if adb root >/dev/null 2>&1 && sleep 3 && [ "$(sh whoami)" = root ]; then
  sh settings put global auto_time 0
  clock=1
fi
sh svc power stayon true
sh dumpsys battery unplug
sh settings put global heads_up_notifications_enabled 0 || true
# Instant transitions: a shot never catches a page halfway.
for a in window_animation_scale transition_animation_scale animator_duration_scale; do
  sh settings put global "$a" 0
done
adb install -r -d "$apk" >/dev/null # -d: a debug build may carry a lower code than the one before

# The screen's size and the centre of the node whose content-desc starts with $1 (uiautomator).
size=$(sh wm size | sed -n 's/.*: \([0-9]*\)x.*/\1/p' | tail -1)
node() {
  sh uiautomator dump /sdcard/ui.xml >/dev/null
  adb exec-out cat /sdcard/ui.xml | tr '>' '\n' |
    grep -F "content-desc=\"$1" | sed -n 1p |
    sed -n 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/p' |
    awk '{ print int(($1 + $3) / 2), int(($2 + $4) / 2) }'
}
tap() {
  local at
  at=$(node "$1")
  [ -n "$at" ] || { echo "no \"$1\" on the screen" >&2; adb exec-out screencap -p > "$out/failed.png"; exit 1; }
  # shellcheck disable=SC2086
  sh input tap $at
}
shot() { sleep "${2:-2}"; adb exec-out screencap -p > "$out/$1.$lang.png"; }
launch() {
  for _ in $(seq 180); do # a watch that just booted shows "Starting…" for minutes
    sh am start -n "$pkg/com.ensydo.wear.MainActivity" "$@" >/dev/null 2>&1
    # grep -c, not -q: -q stops reading, and pipefail takes the broken pipe for a failure
    [ "$(sh dumpsys activity activities | grep -c "ResumedActivity.*$pkg/com.ensydo.wear.MainActivity")" -gt 0 ] && return
    sleep 1
  done
  echo "the app didn't come up" >&2
  exit 1
}

for lang in en de; do
  [ -n "${clock:-}" ] && sh date 111009412026 >/dev/null
  sh input keyevent KEYCODE_WAKEUP
  sh am force-stop "$pkg"
  sh pm clear "$pkg" >/dev/null
  if [ "$lang" = de ]; then loc=de-DE; else loc=en-US; fi
  sh cmd locale set-app-locales "$pkg" --locales "$loc"
  # Upcoming's days relative to the emulator's today
  today=$(sh date +%F)
  sed -e "s/DAY+1/$(date -d "$today +1 day" +%F)/; s/DAY+2/$(date -d "$today +2 day" +%F)/; s/DAY+3/$(date -d "$today +3 day" +%F)/" \
    "$here/demo-view.$lang.json" > "$work/view.json"
  adb shell run-as "$pkg" sh -c "'mkdir -p files && cat > files/test-view.json'" < "$work/view.json"
  adb shell am broadcast -n "$pkg/com.ensydo.wear.TestHooks" -a com.ensydo.wear.TEST_VIEW >/dev/null

  # Today
  launch
  shot today 6 # settled: no scroll indicator fading, no ripple

  # The tile, through the system's debug surface (Wear OS 4+), before the tick: the watch keeps
  # a ticked task off its count until the phone has it
  sh am broadcast -a com.google.android.wearable.app.DEBUG_SURFACE --es operation add-tile \
    --ecn component "$pkg/com.ensydo.wear.TodayTile" >/dev/null
  sh am broadcast -a com.google.android.wearable.app.DEBUG_SYSUI --es operation show-tile --ei index 0 >/dev/null
  shot tile 4
  sh am broadcast -a com.google.android.wearable.app.DEBUG_SURFACE --es operation clear-tiles >/dev/null || true
  sh input keyevent KEYCODE_HOME
  launch
  sleep 2

  # A task ticked off: the row shows its tick for 350 ms, then goes (MainActivity.kt, TaskRow).
  # Tap and take the screen 120 ms later, on the watch itself.
  if [ "$lang" = de ]; then row='Tisch für Freitag'; else row='Book a table'; fi
  at=$(node "$row")
  [ -n "$at" ] || { echo "no \"$row\" row" >&2; exit 1; }
  sh "input tap $at; sleep 0.12; screencap -p /sdcard/tick.png"
  adb pull -q /sdcard/tick.png "$out/tick.$lang.png" 2>/dev/null || adb pull /sdcard/tick.png "$out/tick.$lang.png" >/dev/null

  # Upcoming: a swipe to the left, from the ticked view again (TEST_CLEAR drops the tick and its Undo)
  adb shell am broadcast -n "$pkg/com.ensydo.wear.TestHooks" -a com.ensydo.wear.TEST_CLEAR >/dev/null
  adb shell am broadcast -n "$pkg/com.ensydo.wear.TestHooks" -a com.ensydo.wear.TEST_VIEW >/dev/null
  sleep 1
  sh input swipe $((size * 85 / 100)) $((size / 2)) $((size * 15 / 100)) $((size / 2)) 200
  shot upcoming 3

  # A new task from the +: "Added to Inbox". (The speech screen before it is the system's, and
  # needs Google, which an emulator doesn't reach.) Debug builds open on it with `test_added` and
  # the new title in `test_title` (MainActivity.kt); it shows for 1.8 s, so the screen is taken as
  # soon as the launch is drawn.
  if [ "$lang" = de ]; then added='Hafermilch kaufen'; else added='Buy oat milk'; fi
  sh am force-stop "$pkg"
  sh am start -W -n "$pkg/com.ensydo.wear.MainActivity" --ez test_added true --es test_title "'$added'" >/dev/null
  adb exec-out screencap -p > "$out/add.$lang.png"
  sh am force-stop "$pkg"
done

sh cmd locale set-app-locales "$pkg" --locales "" || true
for a in window_animation_scale transition_animation_scale animator_duration_scale; do
  sh settings put global "$a" 1
done
sh dumpsys battery reset
sh svc power stayon false
[ -n "${clock:-}" ] && sh settings put global auto_time 1
ls -l "$out"
