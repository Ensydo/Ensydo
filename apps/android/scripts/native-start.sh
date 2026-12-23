#!/usr/bin/env bash
# THROWAWAY (cloud/web-back-emulator, never merged): ordinary Back in the web-based Android app
# after b2cc7ecd, on each Android version of dev/android-emu.Dockerfile. Called by
# android-native.yml with <base.apk> <native.apk>; the first is what ships (without the store).
set -uo pipefail
BASE=$(realpath "$1")
export ANDROID_SERIAL=emulator-5554
failed=0
for api in 34 35 36 33; do
  echo "=== android-$api"
  nohup emulator -avd "api$api" -port 5554 -no-window -no-audio -no-boot-anim -gpu swangle_indirect \
    -memory 2048 -cores 4 -no-snapshot -wipe-data > "emulator$api.log" 2>&1 < /dev/null &
  emu=$!
  timeout 180 adb wait-for-device
  up=
  for _ in $(seq 150); do
    [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && { up=1; break; }
    kill -0 $emu 2>/dev/null || break
    sleep 2
  done
  if [ -z "$up" ]; then tail -30 "emulator$api.log"; echo "FAIL android-$api didn't boot"; failed=1
  else
    sleep 30
    # Offline: the app keeps to this device, nothing reaches a server.
    adb shell cmd connectivity airplane-mode enable
    adb shell svc wifi disable; adb shell svc data disable
    adb install -r -g "$BASE" || failed=1
    (cd apps/android && OLD_WEBVIEW=$([ $api = 33 ] && echo 1) timeout 1200 node scripts/back-check.mjs) || failed=1
  fi
  adb emu kill > /dev/null 2>&1; for _ in $(seq 20); do kill -0 $emu 2>/dev/null || break; sleep 1; done; kill -9 $emu 2>/dev/null
  sleep 3
done
exit $failed
