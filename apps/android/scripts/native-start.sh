#!/usr/bin/env bash
# THROWAWAY (cloud/web-anr-touch, never merged): how often the graphics hang comes by touch on
# Android 14, two builds in turn on one emulator, no DevTools; every hang's full traces are kept.
set -uo pipefail
adb() { timeout 240 "$(type -P adb)" "$@"; }
export ANDROID_SERIAL=emulator-5554
mkdir -p wv out; chmod 777 out
declare -A APK=([A]=$(realpath "$1") [B]=$(realpath "$2")) NAME=([A]=0.709.0 [B]=d454cef88)
order="A B B A"; [ $((SHARD%2)) = 0 ] && order="B A A B"
boot() {
  nohup emulator -avd "api$1" -port 5554 -no-window -no-audio -no-boot-anim -gpu swangle_indirect \
    -memory 2048 -cores 4 -no-snapshot -wipe-data > "out/emulator$1.log" 2>&1 < /dev/null &
  emu=$!
  timeout 180 "$(type -P adb)" wait-for-device
  for _ in $(seq 150); do
    [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && { sleep 30; return 0; }
    kill -0 $emu 2>/dev/null || break
    sleep 2
  done
  tail -30 "out/emulator$1.log"; echo "FAIL android-$1 didn't boot"; return 1
}
stop() { adb emu kill > /dev/null 2>&1; for _ in $(seq 20); do kill -0 $emu 2>/dev/null || break; sleep 1; done; kill -9 $emu 2>/dev/null; sleep 3; }
offline() { adb shell cmd connectivity airplane-mode enable; adb shell svc wifi disable; adb shell svc data disable; }

# Android 16's WebView (133) for the Android 14 image, as in the runs before.
boot 36 || exit 1
offline
for p in com.google.android.webview $(adb shell pm list packages com.google.android.trichromelibrary | tr -d '\r' | sed 's/^package://'); do
  for f in $(adb shell pm path $p | tr -d '\r' | sed 's/^package://'); do adb pull "$f" "wv/$p-$(basename $f)"; done
done
for f in $(adb shell 'find /product /system -iname "*trichromelibrary*.apk*" 2>/dev/null' | tr -d '\r'); do adb pull "$f" "wv/lib-$(basename $f)"; done
stop

boot 34 || exit 1
offline
for f in wv/*richrome*.gz; do [ -f "$f" ] && gunzip -kf "$f"; done
for f in wv/*richrome*.apk wv/com.google.android.webview-*.apk; do [ -f "$f" ] && { echo "note installing $f"; adb install -r -d "$f" 2>&1 | sed 's/^/note /'; }; done
echo "note $(adb shell dumpsys webviewupdate | grep -m1 'Current WebView')"
n=0
for b in $order; do
  n=$((n+1)); name=${NAME[$b]}; export OUT="$PWD/out/$n-$name"; mkdir -p "$OUT"
  echo "=== shard $SHARD round $n: $name"
  adb uninstall com.ensydo.app > /dev/null 2>&1; adb logcat -b all -c; adb install -r -g "${APK[$b]}"
  sleep 3
  timeout 780 python3 apps/android/scripts/back-released.py "$name, shard $SHARD round $n" | tee "$OUT/check.txt"
  adb logcat -d -b events > "$OUT/events.txt"; adb logcat -d > "$OUT/logcat.txt"
  a=$(grep "am_anr.*com.ensydo.app" "$OUT/events.txt" | head -1 | cut -c1-330)
  if [ -n "$a" ]; then r="HANG $a"
  elif grep -q ": 7 passed, 0 failed" "$OUT/check.txt"; then r=clean
  else r="NO ANSWER"; fi
  echo "note RESULT shard $SHARD round $n $name: $r"
  if [ "$r" != clean ]; then
    sleep 10; adb root > /dev/null; sleep 3; adb wait-for-device
    adb pull /data/anr "$OUT/anr"; adb shell dumpsys dropbox --print data_app_anr > "$OUT/dropbox.txt"
    adb unroot > /dev/null; sleep 3; adb wait-for-device
  fi
done
stop
chmod -R a+rX out
