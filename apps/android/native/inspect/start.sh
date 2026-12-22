#!/usr/bin/env bash
# Times the native app's cold starts on an emulator, and where each one's time goes.
#   apps/android/native/inspect/start.sh <out dir> <name>=<apk> [<name>=<apk>]
# With two APKs (before and after) they take turns on the same emulator with the same account, so
# the machine's speed is the same for both: only compare numbers of one run.
# Each APK's starts are timed twice: `fresh`, as right after an install or an update (Android has
# compiled nothing yet), and `compiled`, with the code its baseline profile names compiled ahead (what
# Android does by itself while the phone charges, and Google Play at the install).
# Env: smoke.sh's (SMOKE_CLI, SMOKE_HOST_SERVER, SMOKE_APP_SERVER), and
#   START_ROUNDS (3) turns per APK, START_RUNS (4) timed starts per turn and state,
#   START_TRACE=1: one more start per APK under simpleperf, as text (main-<name>.txt), and
#   START_RECORD=1: one APK, built with -PensydoReadable=true: writes its baseline profile
#   (baseline-prof.txt) instead of timing it. README.md says how the app takes it.
set -euo pipefail
INSPECT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
OUT=$1
shift
mkdir -p "$OUT"
rounds=${START_ROUNDS:-3}
runs=${START_RUNS:-4}
# shellcheck source=../smoke/lib.sh
. "$INSPECT/../smoke/lib.sh"
# shellcheck source=seed.sh
. "$INSPECT/seed.sh"

device() { adb shell "$@" < /dev/null; }
finish() {
  local code=$?
  adb logcat -d -b main,system,crash > "$OUT/logcat.txt" 2> /dev/null || true
  [ "$code" -eq 0 ] || shot zz-last 2> /dev/null || true
  if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then
    echo "the app crashed:"
    grep -A 30 "FATAL EXCEPTION" "$OUT/logcat.txt" | head -60
    code=1
  fi
  rm -f "$OUT/ui.xml"
  adb emu kill > /dev/null 2>&1 || true
  exit "$code"
}
trap finish EXIT

# Each build machine signs with its own debug key; one key for both, so one installs over the other
# and the account stays.
names=()
declare -A apks=()
tools=$(find "$SDK/build-tools" -mindepth 1 -maxdepth 1 | sort -V | tail -1)
keytool -genkeypair -keystore "$OUT/start.jks" -storepass android -alias start -keyalg RSA -validity 30 -dname CN=start 2> /dev/null
for pair in "$@"; do
  name=${pair%%=*}
  [[ $name =~ ^[a-z]+$ ]] || { echo "not a name: $name" >&2; exit 2; }
  "$tools/apksigner" sign --ks "$OUT/start.jks" --ks-pass pass:android --out "$OUT/$name.apk" "${pair#*=}"
  names+=("$name")
  apks[$name]="$OUT/$name.apk"
done
rm -f "$OUT/start.jks"

new_account
seed > "$OUT/seed.log" 2>&1 &
seeding=$!
boot_emulator
for scale in window_animation_scale transition_animation_scale animator_duration_scale; do
  device settings put global "$scale" 0
done
install_app "${apks[${names[0]}]}"
wait "$seeding" || { echo "the seed failed:" >&2; tail -20 "$OUT/seed.log" >&2; exit 1; }
device am start -W -n "$PKG/.MainActivity" > /dev/null
sign_in "" "Seeded"
# The trace of every effect costs time of its own.
device setprop log.tag.EnsydoDriver INFO
sleep 5

# Leaves the app as a person does (Home: the app keeps what it showed for the next start), then ends its process.
leave() {
  device input keyevent KEYCODE_HOME
  sleep 1.5
  device am force-stop "$PKG"
  sleep 0.5
}
# One cold start; sets `line` to its steps ("listPainted=<ms> activity=… cpu=…").
start() {
  local pid log
  device am start -W -n "$PKG/.MainActivity" > "$OUT/am-start.txt"
  pid=$(adb shell pidof "$PKG" | tr -d '\r')
  [ -n "$pid" ] || { echo "the app isn't running" >&2; return 1; }
  line=
  for _ in $(seq 1 60); do
    log=$(adb logcat -d --pid="$pid" -s EnsydoStart:I | tr -d '\r')
    if [[ $log == *"steps "* ]]; then
      line="listPainted=$(sed -n 's/.*listPainted \([0-9]*\) ms.*/\1/p' <<< "$log" | head -1) $(sed -n 's/.*steps //p' <<< "$log" | head -1)"
      break
    fi
    sleep 0.5
  done
  if [ -z "$line" ]; then
    echo "the list never painted" >&2
    # Where every thread is: a start that hangs says nothing in the log.
    adb root > /dev/null && adb wait-for-device
    device debuggerd -j "$pid" > "$OUT/hung-java.txt" 2>&1 || true
    device debuggerd -b "$pid" > "$OUT/hung-native.txt" 2>&1 || true
    return 1
  fi
  # What goes on after the list isn't cut off: the next start would pay for it.
  sleep 2
}
# Compiles what the APK's baseline profile names, and nothing learnt on this emulator.
compile() {
  device am force-stop "$PKG"
  device pm art clear-app-profiles "$PKG" > /dev/null
  device am broadcast -f 0x20 -a androidx.profileinstaller.action.INSTALL_PROFILE \
    -n "$PKG/androidx.profileinstaller.ProfileInstallReceiver" | tee "$OUT/profile-install.txt"
  # The receiver answers 1 when the profile is there (2: it was already).
  grep -qE "result=[12]\b" "$OUT/profile-install.txt" || echo "::warning::the baseline profile wasn't installed"
  device am force-stop "$PKG"
  device cmd package compile -m speed-profile -f "$PKG"
  device dumpsys package dexopt | grep -A 6 -F "[$PKG]" || true
}

if [ "${START_RECORD:-}" = 1 ]; then
  adb root > /dev/null && adb wait-for-device
  device pm art clear-app-profiles "$PKG" > /dev/null
  for i in $(seq 1 6); do
    leave
    start
    echo "recording $i: $line"
    # The first things a person does then: scroll, open a task, Browse, Today and Upcoming.
    device input swipe 540 1700 540 700 250
    sleep 1
    device input swipe 540 700 540 1700 250
    sleep 1
    tap "Seeded" && sleep 1.5 && device input keyevent KEYCODE_BACK && sleep 1
    tap nav-browse && sleep 1.5 && device input keyevent KEYCODE_BACK && sleep 1
    # The runtime writes what it saw on this signal (what BaselineProfileRule does as well).
    device kill -SIGUSR1 "$(adb shell pidof "$PKG" | tr -d '\r')"
    sleep 2
  done
  device pm dump-profiles --dump-classes-and-methods "$PKG"
  adb pull "/data/misc/profman/$PKG-primary.prof.txt" "$OUT/recorded.txt" > /dev/null
  # The app's own code: AndroidX and Compose ship theirs with their libraries, and Android merges them.
  # Without what the compiler makes anew each time (lambdas' numbers change; R8 drops lines that match nothing).
  grep -E '^[HSP]*L(com/ensydo|uniffi|com/sun/jna|org/json|kotlinx?/)' "$OUT/recorded.txt" |
    LC_ALL=C sort -u > "$OUT/baseline-prof.txt"
  wc -l "$OUT/recorded.txt" "$OUT/baseline-prof.txt"
  exit 0
fi

# What each of the app's busiest threads does during one start (threads, then stack-<name>-<thread>), and
# what its main thread waits for (waits-<name>: the time off the processor, by stack).
trace() {
  adb root > /dev/null && adb wait-for-device
  local kind recorder pid tid thread report
  for kind in busy waits; do
    leave
    local how=(-e cpu-clock -f 2000)
    [ "$kind" = busy ] || how+=(--trace-offcpu)
    device simpleperf record -a "${how[@]}" -g --duration 9 -o /data/local/tmp/start.data > "$OUT/simpleperf-$kind-$1.log" 2>&1 &
    recorder=$!
    sleep 1.5
    start
    echo "$kind: $line"
    pid=$(adb shell pidof "$PKG" | tr -d '\r')
    wait "$recorder" || { tail -5 "$OUT/simpleperf-$kind-$1.log"; continue; }
    report=(simpleperf report -i /data/local/tmp/start.data)
    if [ "$kind" = waits ]; then
      device "${report[@]}" --tids "$pid" -g caller --sort comm --percent-limit 3 > "$OUT/waits-$1.txt" 2>&1 || true
      continue
    fi
    device "${report[@]}" --pids "$pid" --sort comm,tid --percent-limit 1 > "$OUT/threads-$1.txt" 2>&1 || true
    device "${report[@]}" --tids "$pid" --children --sort symbol --percent-limit 0.7 > "$OUT/stack-$1-main.txt" 2>&1 || true
    # The four busiest: the last column is the thread's id.
    while read -r tid thread; do
      device "${report[@]}" --tids "$tid" --children --sort symbol --percent-limit 1 > "$OUT/stack-$1-$thread-$tid.txt" 2>&1 || true
    done < <(tr -d '\r' < "$OUT/threads-$1.txt" | awk '/^[0-9.]+%/ && n++ < 4 { print $NF, $2 }' | tr -c 'A-Za-z0-9 \n' _)
  done
}

: > "$OUT/starts.txt"
for round in $(seq 1 "$rounds"); do
  order=("${names[@]}")
  # Every other round the other way around, so neither always runs on the warmer machine.
  if [ $((round % 2)) -eq 0 ] && [ "${#names[@]}" -eq 2 ]; then order=("${names[1]}" "${names[0]}"); fi
  for name in "${order[@]}"; do
    leave
    adb install -r "${apks[$name]}" > /dev/null
    for state in fresh compiled; do
      [ "$state" = fresh ] || compile
      # The first start of a new install unpacks and sets up: not timed.
      start
      for i in $(seq 1 "$runs"); do
        leave
        start
        echo "$name $state $line" | tee -a "$OUT/starts.txt"
      done
    done
    if [ "${START_TRACE:-}" = 1 ] && [ "$round" = "$rounds" ]; then trace "$name"; fi
  done
done
python3 "$INSPECT/start-table.py" "$OUT/starts.txt" "${names[@]}" | tee "$OUT/start.md"
[ -z "${GITHUB_STEP_SUMMARY:-}" ] || cat "$OUT/start.md" >> "$GITHUB_STEP_SUMMARY"
