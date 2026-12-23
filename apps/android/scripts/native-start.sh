#!/usr/bin/env bash
# THROWAWAY (cloud/web-back-emulator, never merged): ordinary Back in the web-based Android app
# after b2cc7ecd, on each Android version of dev/android-emu.Dockerfile. Called by
# android-native.yml with <base.apk> <native.apk>; the first is what ships (without the store).
set -uo pipefail
adb() { timeout 240 "$(type -P adb)" "$@"; }
BASE=$(realpath "$1")
export ANDROID_SERIAL=emulator-5554
failed=0
mkdir -p wv
for api in 36 34 34 34; do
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
    if [ $api = 36 ]; then
      # Only its WebView (133) and the library that comes with it, for the older ones below: what a
      # phone there has once it's updated (below 125 the app shows the page that says to update).
      for p in com.google.android.webview $(adb shell pm list packages com.google.android.trichromelibrary | tr -d '\r' | sed 's/^package://'); do
        for f in $(adb shell pm path $p | tr -d '\r' | sed 's/^package://'); do adb pull "$f" "wv/$p-$(basename $f)"; done
      done
      adb shell dumpsys package com.google.android.webview | grep -E "versionName|usesStaticLibraries|TrichromeLibrary" | head
      adb shell dumpsys package libraries 2>/dev/null | grep -i trichrome | head -5
      adb shell 'ls /product/app /system/app /product/priv-app | grep -iE "webview|trichrome"; find /product /system -iname "*trichrome*" 2>/dev/null'
      for f in $(adb shell 'find /product /system -iname "*trichromelibrary*.apk*" 2>/dev/null' | tr -d '\r'); do adb pull "$f" "wv/lib-$(basename $f)"; done
      ls -la wv
    else
      for f in wv/*richrome*.gz; do [ -f "$f" ] && gunzip -kf "$f"; done
      for f in wv/*richrome*.apk wv/com.google.android.webview-*.apk; do [ -f "$f" ] && { echo "note installing $f"; adb install -r -d "$f" 2>&1 | sed 's/^/note /'; }; done
      echo "note $(adb shell dumpsys webviewupdate | grep -m1 'Current WebView')"
    fi
    if [ $api != 36 ]; then
    adb root; sleep 3; adb wait-for-device
    for v in 709 708; do
      [ $v = 708 ] && [ $api != 34 ] && continue
      adb uninstall com.ensydo.app > /dev/null 2>&1
      adb install -g "out/$v.apk" || failed=1
      timeout 1200 python3 apps/android/scripts/back-released.py "$v on Android $api" || failed=1
    done
    fi
  fi
  adb emu kill > /dev/null 2>&1; for _ in $(seq 20); do kill -0 $emu 2>/dev/null || break; sleep 1; done; kill -9 $emu 2>/dev/null
  sleep 3
done
exit $failed
