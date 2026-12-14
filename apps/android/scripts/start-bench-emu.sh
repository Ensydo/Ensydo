#!/usr/bin/env bash
# The Android app's cold start on the emulator, its release build (MAUZHD3D): boots the emulator
# image's phone (dev/android-emu.Dockerfile) as native-start.sh does, then runs test/start-bench.ts
# on the bench APK (build.gradle's `bench`: the release build, debug-signed, its WebView
# inspectable) against an e2e server on this machine's Postgres (TEST_ADMIN_DATABASE_URL).
# android-start.yml runs it in that image with the repo mounted and installed:
#
#   apps/android/scripts/start-bench-emu.sh <bench.apk> [start-bench.ts options…]
#
# SUMMARY=<file> also appends start-bench's table there (markdown).
set -euo pipefail
APK=$(realpath "${1:?usage: start-bench-emu.sh <bench.apk> [options…]}")
shift
SERIAL=emulator-5554
AVD=${AVD:-gate}
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
adb() { command adb -s $SERIAL "$@"; }

nohup emulator -avd "$AVD" -port 5554 -no-window -no-audio -no-boot-anim -gpu swangle_indirect \
  -memory 1536 -cores 4 -no-snapshot -wipe-data > /tmp/emulator.log 2>&1 < /dev/null &
emu=$!
trap 'adb emu kill >/dev/null 2>&1 || true; sleep 2; kill $emu 2>/dev/null || true' EXIT
timeout 180 command adb -s $SERIAL wait-for-device
for i in $(seq 120); do
  [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
  kill -0 $emu 2>/dev/null || { tail -30 /tmp/emulator.log; echo "the emulator exited while booting"; exit 1; }
  [ "$i" = 120 ] && { tail -30 /tmp/emulator.log; echo "the emulator didn't boot in 4 min"; exit 1; }
  sleep 2
done
echo "--- booted ($(adb shell getprop ro.build.version.release | tr -d '\r'))"
# Let the boot's own work settle before timing anything.
sleep 30

out=$(mktemp)
ANDROID_SERIAL=$SERIAL pnpm -C "$REPO/apps/android" exec tsx test/start-bench.ts "$APK" "$@" | tee "$out"
[ -z "${SUMMARY:-}" ] || {
  echo "### Cold start of the release build (emulator)"
  echo
  grep '(median of' "$out" | sed 's/^/- /'
  echo
  sed -n '/^| step |/,$p' "$out"
  echo
} >> "$SUMMARY"
