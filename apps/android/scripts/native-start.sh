#!/usr/bin/env bash
# THROWAWAY (cloud/web-back-emulator, never merged): ordinary Back in the web-based Android app
# after b2cc7ecd, on each Android version of dev/android-emu.Dockerfile. Called by
# android-native.yml with <base.apk> <native.apk>; the first is what ships (without the store).
set -uo pipefail
# No adb call hangs on an emulator that died.
adb() { timeout 240 "$(type -P adb)" "$@"; }
BASE=$(realpath "$1")
export ANDROID_SERIAL=emulator-5554
failed=0
mkdir -p wv
n=0
for api in 36 34 34 34; do
  n=$((n+1)); gpu=swangle_indirect; echo "note gpu $gpu"
  echo "=== android-$api"
  nohup emulator -avd "api$api" -port 5554 -no-window -no-audio -no-boot-anim -gpu $gpu \
    -memory 2048 -cores 4 -no-snapshot -wipe-data > "emulator$api.log" 2>&1 < /dev/null &
  emu=$!
  timeout 180 "$(type -P adb)" wait-for-device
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
    round=$((n-1)); order="tour touch"; [ $((round%2)) = 0 ] && order="touch tour"
    for what in $order; do
      echo "=== round $round: $what"
      adb uninstall com.ensydo.app > /dev/null 2>&1; adb logcat -b events -c; adb install -r -g "$BASE" || failed=1
      sleep 3
      if [ $what = touch ]; then timeout 540 python3 apps/android/scripts/back-released.py "touch, round $round" || failed=1
      else (cd apps/android && timeout 540 node scripts/back-check.mjs) || failed=1; fi
      a=$(adb logcat -d -b events | grep "am_anr.*com.ensydo.app" | head -3)
      echo "note RESULT round $round $what: ${a:-no hang}"
    done
    fi
  fi
  grep -iE 'gpu|renderer|vulkan|swiftshader|angle' "emulator$api.log" | head -8 | sed 's/^/note emu: /'
  # Why Android said the app doesn't respond, and what its main thread did then.
  if [ $api != 36 ]; then
    adb root > /dev/null; sleep 2; adb wait-for-device
    adb logcat -d -b events | grep -E "am_anr|am_proc_start.*ensydo|am_kill.*ensydo" | sed 's/^/note events: /' | tail
    for tag in data_app_anr system_app_anr system_server_anr; do adb shell dumpsys dropbox --print $tag > anr.txt 2>/dev/null
      echo "note $tag: $(grep -c "^Subject" anr.txt) subjects"
      grep -E "^(Process|Subject|Package|Load|CPU usage|ErrorId|Foreground)|TOTAL|% [0-9]+/|cpu=|avg10" anr.txt | head -40 | sed 's/^/note anr: /'
      grep -nE '^"main" prio' anr.txt | head -3 | cut -d: -f1 | while read -r n; do sed -n "$n,$((n+45))p" anr.txt | sed 's/^/note main: /'; echo "note main: ----"; done
      grep -E '^"(CrRendererMain|Chrome_InProcGpuThread|RenderThread|hwuiTask0|CapacitorPlugins|JavaBridge)' -A14 anr.txt | head -60 | sed 's/^/note thread: /'
    done
  fi
  adb emu kill > /dev/null 2>&1; for _ in $(seq 20); do kill -0 $emu 2>/dev/null || break; sleep 1; done; kill -9 $emu 2>/dev/null
  sleep 3
done
exit $failed
