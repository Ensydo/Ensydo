#!/usr/bin/env bash
# The spike's emulator smoke run: boots an x86_64 emulator, installs the APK, drives the app
# through adb (UI Automator dumps to find what to tap) and saves screenshots and logcat.
#   spike/native/smoke.sh <apk> <out dir>
# Optional: SMOKE_SERVER=http://10.0.2.2:<port> SMOKE_EMAIL=… SMOKE_PASSWORD=… also signs in and syncs.
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
APK=$1
OUT=$2
mkdir -p "$OUT"
SDK=${ANDROID_HOME:-$ANDROID_SDK_ROOT}
IMAGE="system-images;android-35;google_apis;x86_64"
PKG=com.ensydo.spike
export PATH="$SDK/cmdline-tools/latest/bin:$SDK/platform-tools:$SDK/emulator:$PATH"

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
adb install -r "$APK"
adb logcat -c

shot() { adb exec-out screencap -p > "$OUT/$1.png"; }
dump() { adb shell uiautomator dump /sdcard/ui.xml > /dev/null && adb shell cat /sdcard/ui.xml; }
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
# Waits until the screen shows this text.
see() {
  for _ in $(seq 1 30); do
    dump | grep -qF "$1" && return 0
    sleep 1
  done
  echo "never saw: $1" >&2
  dump > "$OUT/ui-missing.xml"
  return 1
}
type_text() { adb shell input text "$(printf '%s' "$1" | sed 's/ /%s/g')"; }

finish() {
  local code=$?
  adb logcat -d > "$OUT/logcat.txt" 2>/dev/null || true
  shot zz-last 2>/dev/null || true
  if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then
    echo "the app crashed:"
    grep -A 30 "FATAL EXCEPTION" "$OUT/logcat.txt" | head -60
    code=1
  fi
  adb emu kill > /dev/null 2>&1 || true
  exit $code
}
trap finish EXIT

# shellcheck source=/dev/null
. "$HERE/smoke-steps.sh"
