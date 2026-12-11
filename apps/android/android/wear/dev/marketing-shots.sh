#!/usr/bin/env bash
# Marketing shots of the real watch app's Today screen for the site's hero (apps/site/src/assets/
# shots/hero-watch.{light,dark,de.light,de.dark}.png): the debug APK on a running Wear OS emulator,
# fed the demo views next to this script (the hero phone's Today, apps/web/e2e-marketing) through
# TestHooks, then a screencap with everything outside the round screen made transparent.
#
#   ANDROID_SERIAL=emulator-5610 apps/android/android/wear/dev/marketing-shots.sh [wear-debug.apk]
#
# Needs a round Wear OS AVD (system-images;android-34;android-wear;x86_64, device
# wearos_large_round: 454 px) booted (apps/android/README.md, "The watch app") and docker (for
# ImageMagick). Wear is always dark, so light and dark are the same picture.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../../../.." && pwd)
apk=${1:-$here/../build/outputs/apk/debug/wear-debug.apk}
out=$repo/apps/site/src/assets/shots
: "${ANDROID_SERIAL:?set ANDROID_SERIAL to the watch emulator}"
pkg=com.ensydo.app
work=$(mktemp -d "$repo/.wear-shots.XXXX")  # under /workspace: docker bind mounts work there
trap 'rm -rf "$work"' EXIT

# Awake, not charging (the charging screen would cover the app); the app's launch below waits
# until it's on top (a watch that just booted shows "Starting…" for a while).
# The hero's moment (apps/web/e2e-marketing: Tue 2026-11-10, 9:41), where the image allows root.
if adb root >/dev/null 2>&1 && sleep 3 && [ "$(adb shell whoami | tr -d '\r')" = root ]; then
  adb shell settings put global auto_time 0
  adb shell date 111009412026 >/dev/null
  clock=1
fi
adb shell dumpsys battery unplug
adb shell input keyevent KEYCODE_WAKEUP
adb install -r "$apk" >/dev/null
# A clean, quiet screen: no notifications, full battery, 10:09 in the status bar isn't shown on
# Wear apps anyway.
adb shell settings put global heads_up_notifications_enabled 0 || true

for lang in en de; do
  adb shell am force-stop "$pkg"
  adb shell pm clear "$pkg" >/dev/null
  if [ "$lang" = de ]; then adb shell cmd locale set-app-locales "$pkg" --locales de-DE
  else adb shell cmd locale set-app-locales "$pkg" --locales en-US; fi
  # Upcoming's days relative to the emulator's today
  today=$(adb shell date +%F | tr -d '\r')
  sed -e "s/DAY+1/$(date -d "$today +1 day" +%F)/; s/DAY+2/$(date -d "$today +2 day" +%F)/; s/DAY+3/$(date -d "$today +3 day" +%F)/" \
    "$here/demo-view.$lang.json" > "$work/view.json"
  adb shell run-as "$pkg" sh -c "'mkdir -p files && cat > files/test-view.json'" < "$work/view.json"
  adb shell am broadcast -n "$pkg/com.ensydo.wear.TestHooks" -a com.ensydo.wear.TEST_VIEW >/dev/null
  for _ in $(seq 60); do
    adb shell am start -n "$pkg/com.ensydo.wear.MainActivity" --es open today >/dev/null 2>&1
    adb shell dumpsys activity activities | grep -q "ResumedActivity.*$pkg/com.ensydo.wear.MainActivity" && break
    sleep 1
  done
  sleep 6  # the screen settled: no scroll indicator fading, no ripple
  adb exec-out screencap -p > "$work/raw.$lang.png"
done
adb shell cmd locale set-app-locales "$pkg" --locales "" || true

# Transparent outside the circle, so the site can put its own watch case around it.
docker run --rm -v "$work:$work" -w "$work" alpine:3.20 sh -c '
  apk add -q imagemagick >/dev/null
  for l in en de; do
    s=$(magick identify -format %w raw.$l.png); r=$((s / 2))
    magick raw.$l.png \( -size ${s}x${s} xc:none -fill white -draw "circle $r,$r $r,0" \) \
      -compose DstIn -composite -strip watch.$l.png
  done'
mkdir -p "$out"
for v in light dark; do
  cp "$work/watch.en.png" "$out/hero-watch.$v.png"
  cp "$work/watch.de.png" "$out/hero-watch.de.$v.png"
done
adb shell dumpsys battery reset
[ -n "${clock:-}" ] && adb shell settings put global auto_time 1
ls -l "$out"/hero-watch.*
