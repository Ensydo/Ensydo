#!/usr/bin/env bash
# The spike's Macrobenchmark on the emulator (MAUZHD3D): boots the emulator image's phone
# (dev/android-emu.Dockerfile, as ../scripts/native-start.sh does), installs the release app and
# the benchmark, runs StartupBenchmark and writes its results to <out> (the JSON, the traces) and
# a table (summary.mjs). android-startspike.yml runs it in that image:
#
#   apps/android/startspike/run-bench.sh <app.apk> <bench.apk> <out> [instrumentation args…]
#
# e.g. `-e modes list500,snapshot -e iterations 5`. On a phone (adb sees one device), the same
# without the emulator: NO_EMULATOR=1.
set -euo pipefail
APP=$(realpath "${1:?usage: run-bench.sh <app.apk> <bench.apk> <out> [args…]}")
BENCH=$(realpath "${2:?}")
OUT=$(realpath -m "${3:?}")
shift 3
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
mkdir -p "$OUT"

if [ -z "${NO_EMULATOR:-}" ]; then
  export ANDROID_SERIAL=emulator-5554
  nohup emulator -avd "${AVD:-gate}" -port 5554 -no-window -no-audio -no-boot-anim -gpu swangle_indirect \
    -memory 1536 -cores 4 -no-snapshot -wipe-data > "$OUT/emulator.log" 2>&1 < /dev/null &
  emu=$!
  trap 'adb emu kill >/dev/null 2>&1 || true; sleep 2; kill $emu 2>/dev/null || true' EXIT
  timeout 180 adb wait-for-device
  for i in $(seq 120); do
    [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
    kill -0 $emu 2>/dev/null || { tail -30 "$OUT/emulator.log"; echo "the emulator exited while booting"; exit 1; }
    [ "$i" = 120 ] && { tail -30 "$OUT/emulator.log"; echo "the emulator didn't boot in 4 min"; exit 1; }
    sleep 2
  done
  echo "--- booted"
  sleep 30
fi
echo "--- $(adb shell getprop ro.product.model | tr -d '\r'), Android $(adb shell getprop ro.build.version.release | tr -d '\r')"

adb install -r "$APP" >/dev/null
adb install -r "$BENCH" >/dev/null
DEV=/sdcard/Android/media/com.ensydo.startspike.bench
# Every start's line (Start.report) kept to the end
adb logcat -G 16M
adb logcat -c
adb shell rm -rf "$DEV"
set +e
adb shell am instrument -w -r \
  -e androidx.benchmark.suppressErrors EMULATOR,LOW-BATTERY,UNLOCKED \
  -e no-isolated-storage true \
  "$@" com.ensydo.startspike.bench/androidx.test.runner.AndroidJUnitRunner | tr -d '\r' | tee "$OUT/instrument.txt" |
  grep -E 'INSTRUMENTATION_STATUS: (test|stream)=|FAILURES|OK \(|Error|Exception' | grep -v '^INSTRUMENTATION_STATUS: stream=$' || true
set -e
adb logcat -d -s StartSpike:I > "$OUT/logcat.txt" || true
adb pull "$DEV" "$OUT/device" >/dev/null || true
json=$(find "$OUT/device" -name '*benchmarkData.json' 2>/dev/null | head -1 || true)
[ -n "$json" ] || { echo "no results; the instrumentation's end:"; tail -40 "$OUT/instrument.txt"; exit 1; }
node "$HERE/summary.mjs" "$json" "$OUT/logcat.txt" | tee "$OUT/summary.md"
grep -q 'FAILURES' "$OUT/instrument.txt" && { echo "some benchmarks failed"; exit 1; }
grep "data failed" "$OUT/logcat.txt" && { echo "a start read no data (above)"; exit 1; }
exit 0
