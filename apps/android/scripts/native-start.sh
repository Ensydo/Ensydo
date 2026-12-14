#!/usr/bin/env bash
# What the Rust core's native store costs a cold start (fawPkq8d): the debug APK without it
# (base), and with it (built with -PensydoNative, crates/dev/core-android.sh) once with its dev
# flag off (the library packed, never loaded) and once on (NativeStoreProbe loads it, opens a
# store, writes and reads 500 tasks while the app starts). Each is started cold RUNS times after
# two starts not counted; `am start -W`'s TotalTime, the median and the spread. base runs before
# and after the others, so drift on the runner shows. android-native.yml runs it on GitHub's
# runners in the emulator image (dev/android-emu.Dockerfile):
#
#   apps/android/scripts/native-start.sh <base.apk> <native.apk>
#
# Then the store's own latency with the app started and idle, LAT_RUNS times (default 8): the flag
# holding "idle" (NativeStoreProbe.kt), each step apart (library load, open, write, read; how much
# of each is the Rust call).
#
# RUNS (default 15) sets the count; SUMMARY=<file> also writes the tables there (markdown).
# Fails when the store didn't open, write and read on the phone; slower starts are reported, not failed (a
# shared runner's timings are too noisy to gate on): a person reads the table.
set -euo pipefail
BASE=$(realpath "${1:?usage: native-start.sh <base.apk> <native.apk>}")
NATIVE=$(realpath "${2:?usage: native-start.sh <base.apk> <native.apk>}")
RUNS=${RUNS:-15}
LAT_RUNS=${LAT_RUNS:-8}
PKG=com.ensydo.app
SERIAL=emulator-5554
AVD=${AVD:-gate}
adb() { command adb -s $SERIAL "$@"; }

# The emulator as dev/android-smoke.sh boots it (swangle_indirect: see there), cold, no snapshot.
nohup emulator -avd "$AVD" -port 5554 -no-window -no-audio -no-boot-anim -gpu swangle_indirect \
  -memory 1536 -cores 4 -no-snapshot -wipe-data > emulator.log 2>&1 < /dev/null &
emu=$!
trap 'adb emu kill >/dev/null 2>&1 || true; sleep 2; kill $emu 2>/dev/null || true' EXIT
timeout 180 adb -s $SERIAL wait-for-device
for i in $(seq 120); do
  [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
  kill -0 $emu 2>/dev/null || { tail -30 emulator.log; echo "the emulator exited while booting"; exit 1; }
  [ "$i" = 120 ] && { tail -30 emulator.log; echo "the emulator didn't boot in 4 min"; exit 1; }
  sleep 2
done
echo "--- booted"
# Let the boot's own work settle before timing anything.
sleep 30

# One cold start: its TotalTime in ms.
start() {
  adb shell am force-stop $PKG
  sleep 2
  adb shell am start -W -S -n $PKG/.MainActivity | tr -d '\r' | sed -n 's/^TotalTime: //p'
}
flag() { adb shell run-as $PKG sh -c "'mkdir -p files && $* files/native-store'"; }
install() { adb install -r "$1" >/dev/null; for _ in 1 2; do start >/dev/null; done; }

declare -A times
run() { # label
  local t
  t=$(start)
  [ -n "$t" ] || { echo "no TotalTime for $1"; exit 1; }
  times[$1]+="$t "
}
median() { tr ' ' '\n' | grep . | sort -n | awk '{a[NR]=$1} END {print (NR % 2) ? a[(NR+1)/2] : int((a[NR/2] + a[NR/2+1]) / 2)}'; }
spread() { tr ' ' '\n' | grep . | sort -n | awk 'NR==1 {lo=$1} {hi=$1} END {print lo "–" hi}'; }

install "$BASE"
for _ in $(seq "$RUNS"); do run base; done

install "$NATIVE"
probes=()
for _ in $(seq "$RUNS"); do
  flag rm -f
  run off
  flag touch
  adb logcat -c
  run on
  line=
  for _ in $(seq 20); do
    # One spec per tag (a second one for the same tag replaces the first); I shows E too.
    line=$(adb logcat -d -s NativeStore:I | tr -d '\r' | grep 'NativeStore' || true)
    [ -n "$line" ] && break
    sleep 0.5
  done
  echo "$line"
  # Opened, wrote every task (answer `put`) and read them all back.
  if [[ "$line" != *"open"*"(put;"*"read 500 "* ]]; then
    echo "the native store didn't work on the phone; the app's log:"
    adb logcat -d -b main,crash -s NativeStore:V AndroidRuntime:E DEBUG:V JNA:V linker:V | tail -60
    exit 1
  fi
  probes+=("${line#*NativeStore: }")
done
flag rm -f

# The store's latency with the app started and idle (the probe waits 15 s: flag "idle").
idle=()
for _ in $(seq "$LAT_RUNS"); do
  flag "echo idle >"
  adb logcat -c
  start >/dev/null
  line=
  for _ in $(seq 60); do
    line=$(adb logcat -d -s NativeStore:I | tr -d '\r' | grep 'NativeStore' || true)
    [ -n "$line" ] && break
    sleep 1
  done
  echo "$line"
  [[ "$line" == *"open"*"(put;"*"read 500 "* ]] || { echo "the native store didn't work when idle"; exit 1; }
  idle+=("${line#*NativeStore: }")
done
flag rm -f
# One step's median over the probe lines: the number after "<step> " (e.g. "open", "write 500")
step() { for l in "${idle[@]}"; do sed -n "s/.*$1 \([0-9]*\) ms.*/\1/p" <<< "$l"; done | median; }
rust() { for l in "${idle[@]}"; do sed -n "s/.*$1 [0-9]* ms ([^)]*Rust \([0-9]*\) ms).*/\1/p" <<< "$l"; done | median; }

install "$BASE"
for _ in $(seq "$RUNS"); do run base2; done

table=$(
  echo "| build | median TotalTime | range (ms) | runs |"
  echo "|---|---|---|---|"
  for k in base off on base2; do
    case $k in
      base) name='debug, no native store' ;;
      off) name='with the native store, flag off' ;;
      on) name='with the native store, flag on' ;;
      base2) name='debug, no native store (again)' ;;
    esac
    echo "| $name | $(median <<< "${times[$k]}") ms | $(spread <<< "${times[$k]}") | ${times[$k]}|"
  done
  echo
  echo "The store with the app started (median of $LAT_RUNS, ms; the native store's release-profile .so):"
  echo
  echo "| step | all | of it the Rust call |"
  echo "|---|---|---|"
  echo "| load the libraries (JNA, UniFFI) | $(step load) | |"
  echo "| open | $(step open) | |"
  echo "| write 500 | $(step 'write 500') | $(rust 'write 500') |"
  echo "| read 500 | $(step 'read 500') | $(rust 'read 500') |"
  echo
  echo "The store on the phone, each start with the flag on:"
  echo
  for p in "${probes[@]}"; do echo "- $p"; done
)
echo "$table"
[ -z "${SUMMARY:-}" ] || { echo "### Cold start (emulator, $(adb shell getprop ro.build.version.release | tr -d '\r'))"; echo; echo "$table"; } >> "$SUMMARY"
