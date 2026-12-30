#!/usr/bin/env bash
# dev/android-smoke.sh: the Android emulator check (hQdxapnr), run by
# .github/workflows/ci.yml (job `android`) in the `android` container of dev/compose.e2e.yaml (the emulator,
# /dev/kvm, the commit's image on localhost:8080). Plays e2e-motion/card-frames.spec.ts (every
# phone open/close/new-task path: no card layer dropped as its motion ends, no blank frame, the
# closed sidebar stays out) and e2e-motion/keyboard-card.spec.ts (the floating new task's card
# right above the real soft keyboard, AdUlO6IO) in Brave on the Android emulator (MOTION_ANDROID,
# MOTION_ANDROID_PKG), whose compositor draws like a phone's. The emulator shows a few frames a second, so there the
# layers are what tell a blank frame coming.
#
# Brave, not the system image's Chrome 133: that one plays clip-path animations on the main thread,
# current Chromium (Brave) on the compositor (4V428Ypp). dev/android-emu.Dockerfile pins
# the APK; it's installed on the first boot (a wiped phone), and the phone is then saved as a
# snapshot the later shards boot from in seconds (GATE_BROWSER=com.android.chrome: the old way).
#
# In shards, each on a fresh emulator from that snapshot: its own memory grows by a few hundred MB a minute
# while it plays (~4 GB after boot, 6–9 GB after 12 scenarios). What failed
# runs again alone once; red only if it fails there too and isn't in the quarantine (the rule of
# dev/gate.sh: apps/web/e2e/quarantine.json, packages/release `gate`; xwDCAq4O: release 0.662.0
# stopped on a quarantined test red alone here). Prints `FLAKY n` and `QUARANTINED n` and exits
# non-zero on red.
#
# Every pass (a shard, its rerun) first sets up the phone's way to the app afresh (reach): once
# a shard's emulator had no working `adb reverse` (set once at boot, its error thrown away), so
# the shard and its rerun both got ERR_CONNECTION_REFUSED on every test and the rerun proved
# nothing (FsskEVRo). GATE_DROP_REVERSE=1 removes the reverse before shard 1's first pass, to
# prove the rerun sets it up again.
#
# An emulator that crashes mid-pass (once qemu segfaulted 3 min into shard 2, no memory
# limit near) is the phone breaking, not the app: the watcher stops adb at once, so the test it
# took with it fails then instead of hanging for its 6 min timeout, and the pass goes on with
# what's left on a fresh emulator. Only what failed before the crash counts as flaky; before,
# such a crash made the shard's test and every one after it "flaky" (4 in one run, AfTj7wka).
# GATE_CRASH_AFTER=<s> segfaults the emulator that long into shard 1's first pass, to prove it.
#
# Outside its container (e.g. where rootless Docker can't hand /dev/kvm on), with the app on
# localhost:8080: GATE_AVD, GATE_SERIAL (emulator-<even port>), GATE_APK, and an adb server of its
# own (ANDROID_ADB_SERVER_PORT=5038), so the crash watcher's kill-server leaves the machine's own alone.
set -uo pipefail
SERIAL=${GATE_SERIAL:-emulator-5554}
AVD=${GATE_AVD:-gate}
SHARDS=${GATE_SHARDS:-3}
# Only this one of the shards (ci.yml runs each on a runner of its own); all of them by default.
SHARD=${GATE_SHARD:-}
# Only the tests matching this, each this many times (ci.yml's dispatch inputs, to chase a flake).
GREP=${GATE_GREP:-}
REPEAT=${GATE_REPEAT:-1}
BROWSER=${GATE_BROWSER:-com.brave.browser}
APK=${GATE_APK:-/opt/brave.apk}
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$REPO/apps/web"

# Stops the emulator, its data written out first (the next boot keeps it), and waits until it has
# exited: a boot while the last one still shut down failed with "A snapshot operation for 'gate'
# is pending", and its retry wiped the phone.
EMU_PID=
stop() {
  local i
  adb -s $SERIAL shell sync >/dev/null 2>&1
  adb -s $SERIAL emu kill >/dev/null 2>&1
  [ -n "$EMU_PID" ] || return 0
  for i in $(seq 30); do kill -0 "$EMU_PID" 2>/dev/null || break; sleep 1; done
  kill -9 "$EMU_PID" 2>/dev/null
  wait "$EMU_PID" 2>/dev/null
  EMU_PID=
  sleep 1
}
# One boot of the emulator: from the snapshot boot() saved once it has one (wnTFavtf: ~10 s instead
# of a cold boot's ~1.5 min, three of them a run), cold otherwise (wiped with `wipe`). Nothing is
# saved on exit, so every boot from the snapshot starts the phone as it was when saved: the browser
# installed and never started. LOADED says which it was (the emulator falls back to a cold boot when
# the snapshot doesn't load). Its log goes to the job output when it fails.
SNAPSHOT=
LOADED=
boot_once() {
  local i t0=$SECONDS from
  stop
  LOADED=
  if [ -n "$SNAPSHOT" ] && [ -z "${1:-}" ]; then from=(-snapshot "$SNAPSHOT"); else from=(-no-snapshot-load ${1:+-wipe-data}); fi
  # swangle_indirect, not guest/swiftshader_indirect (LzEAhLez): those load the emulator's legacy
  # SwiftShader GLES on the host, whose JIT makes heap pages executable; SELinux hosts (Fedora, the
  # fastest runner) refuse that (execheap) and the emulator segfaults ~10 s into every boot.
  nohup emulator -avd "$AVD" -port "${SERIAL#emulator-}" -no-window -no-audio -no-boot-anim \
    -gpu swangle_indirect -memory 1536 -cores 4 -no-snapshot-save "${from[@]}" > emulator.log 2>&1 < /dev/null &
  local pid=$!
  EMU_PID=$pid
  if ! timeout 180 adb -s $SERIAL wait-for-device; then
    echo "the emulator didn't come up"; kill $pid 2>/dev/null; return 1
  fi
  for i in $(seq 90); do
    if [ "$(adb -s $SERIAL shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; then
      [ -n "$SNAPSHOT" ] && [ -z "${1:-}" ] && grep -q "Successfully loaded snapshot '$SNAPSHOT'" emulator.log && LOADED=1
      echo "--- booted ($([ -n "$LOADED" ] && echo "snapshot $SNAPSHOT" || echo "cold${1:+, wiped}")) in $((SECONDS - t0)) s"
      return 0
    fi
    kill -0 $pid 2>/dev/null || { echo "the emulator exited while booting"; return 1; }
    sleep 2
  done
  echo "the emulator didn't boot in 3 min"; kill $pid 2>/dev/null; return 1
}
# Closes the crash and "isn't responding" dialogs that came up before the boot turned them off, by
# stopping the app each is about (the launcher starts again by itself): they'd be saved with the
# snapshot, over the browser in every boot from it (Et2q7WQj: the launcher's had the focus).
close_dialogs() {
  local i apps app
  for i in 1 2 3; do
    apps=$(adb -s $SERIAL shell dumpsys window windows 2>/dev/null | tr -d '\r' |
      sed -nE 's/.*Window\{[^}]* Application (Not Responding|Error): ([A-Za-z0-9_.]+).*/\2/p' | sort -u)
    [ -n "$apps" ] || return 0
    for app in $apps; do
      echo "--- a system dialog about $app was up: stopped the app"
      adb -s $SERIAL shell am force-stop "$app"
    done
    sleep 2
  done
  echo "--- a system dialog may still be up, about: $apps"
}
# How much of its CPU time the phone was idle over 5 s, in percent (0 without an answer).
idle() {
  local a b
  a=$(adb -s $SERIAL shell cat /proc/stat 2>/dev/null | tr -d '\r' | sed -n 1p)
  sleep 5
  b=$(adb -s $SERIAL shell cat /proc/stat 2>/dev/null | tr -d '\r' | sed -n 1p)
  # cpu, then user nice system idle iowait irq softirq steal
  awk -v a="$a" -v b="$b" 'BEGIN {
    n = split(a, x, " "); m = split(b, y, " ")
    for (i = 2; i <= 9; i++) t += y[i] - x[i]
    print (n < 9 || m < 9 || t <= 0) ? 0 : int(100 * (y[5] + y[6] - x[5] - x[6]) / t)
  }'
}
# Waits until the phone has finished starting up: idle over 60 % twice in a row (it's 70-75 % at
# rest), 3 min at most. A wiped phone says it has booted long before that: for another 25-45 s
# after the browser's install all four cores were busy (load 34-50, at rest 2), and the first page
# load of a shard ran into its time limit there, in 17 of 280 jobs (5Pc6Ajlu).
settle() {
  local i now calm=0 seen='' t0=$SECONDS
  for i in $(seq 36); do
    now=$(idle)
    seen="$seen $now"
    if [ "$now" -ge 60 ]; then calm=$((calm + 1)); else calm=0; fi
    [ "$calm" -ge 2 ] && { echo "--- the phone came to rest in $((SECONDS - t0)) s (idle %:$seen)"; return; }
  done
  echo "--- the phone didn't come to rest in $((SECONDS - t0)) s, going on (idle %:$seen)"
}
# Boots, once more (wiped) after a failed boot (once a segfault at boot on the fastest
# runner, hHRhBkUq), then sets the browser up: installed if the phone hasn't got it, its data
# cleared, so every shard starts from a fresh browser as it did with a wiped phone. Once it has come
# to rest (settle), it is saved as the snapshot the later boots (shards, reruns, after a crash)
# start from.
# An emulator that died (the memory limit, 6SDshiW2) may not have written its data out: wiped too,
# unless there's a snapshot, which puts the disks back as they were.
WIPE=1
boot() {
  local try t0 out
  alive || [ -n "$SNAPSHOT" ] || WIPE=1
  for try in 1 2; do
    boot_once $WIPE && break
    WIPE=1
    SNAPSHOT=
    echo "--- emulator.log (boot $try of 2):"; tail -60 emulator.log
    [ "$try" = 2 ] && return 1
    sleep 5
  done
  WIPE=
  [ -n "$LOADED" ] && return 0
  # No crash or "isn't responding" dialogs: on a slow emulator one could come up over the browser
  # and take its window's focus, and no keyboard came for a field the page had focused (zm7bSIdc).
  # First of all: the install below takes a minute, and a dialog already up stays (close_dialogs).
  adb -s $SERIAL shell settings put global hide_error_dialogs 1
  adb -s $SERIAL shell settings put secure anr_show_background 0
  if [ "$BROWSER" != com.android.chrome ] && ! adb -s $SERIAL shell pm path "$BROWSER" 2>/dev/null | grep -q package:; then
    t0=$SECONDS
    adb -s $SERIAL install -r "$APK" >/dev/null || { echo "couldn't install $APK"; return 1; }
    echo "--- installed $BROWSER $(cat /opt/brave.version 2>/dev/null) in $((SECONDS - t0)) s"
  else
    adb -s $SERIAL shell pm clear "$BROWSER" >/dev/null
  fi
  echo "--- browser: $BROWSER $(adb -s $SERIAL shell dumpsys package "$BROWSER" | sed -n 's/^ *versionName=//p' | sed -n 1p | tr -d '\r')"
  # The browser without its first-run screens (it reads this file only as the debug app); the app on
  # the phone's localhost (a secure context).
  adb -s $SERIAL shell 'echo "_ --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line'
  adb -s $SERIAL shell am set-debug-app --persistent "$BROWSER" >/dev/null
  settle
  close_dialogs
  t0=$SECONDS
  out=$(adb -s $SERIAL emu avd snapshot save ready 2>&1 | tr -d '\r')
  if [[ $out == *OK* ]]; then
    SNAPSHOT=ready
    echo "--- saved the snapshot $SNAPSHOT in $((SECONDS - t0)) s"
  else
    SNAPSHOT=
    echo "--- couldn't save a snapshot, the next boot is a cold one: $out"
  fi
}
# The app on the phone's localhost:8080: adb reverse to this container's localhost:8080, which
# dev/e2e-entry.sh forwards to ensydo:8080. Sets the reverse up afresh before every pass (adbd can
# restart after boot and drop it) and checks that it's listed and that the app answers here. (An
# HTTP request from the phone through its nc got no answer while Chrome's did, twice.)
reach() {
  local i health
  for i in $(seq 10); do
    adb -s $SERIAL reverse --remove tcp:8080 >/dev/null 2>&1
    adb -s $SERIAL reverse tcp:8080 tcp:8080 >/dev/null 2>&1
    health=$(node -e 'fetch("http://localhost:8080/api/health").then(r => r.text()).then(t => console.log(t.slice(0, 200)), e => console.log(String(e.cause ?? e)))' 2>&1)
    adb -s $SERIAL reverse --list 2>/dev/null | grep -q 'tcp:8080 tcp:8080' && [[ $health == *'"ok":true'* ]] && break
    [ "$i" = 10 ] && {
      echo "no way to the app after 10 tries:"
      echo "  adb reverse --list: $(adb -s $SERIAL reverse --list 2>&1 | tr '\n' ' ')"
      echo "  /api/health from this container: $health"
      return 1
    }
    sleep 3
  done
  echo "--- the phone's way to the app: reverse set, /api/health here: $health"
}
alive() { [ "$(adb -s $SERIAL get-state 2>/dev/null)" = device ]; }
# The failed tests of a Playwright log: the first error line of each and what a toEqual([]) found.
failures() {
  awk '/^  [0-9]+\) / { t = $0; sub(/ [─]+$/, "", t); print t; err = 1; next }
    err && /Error|Timeout|timed out/ { sub(/^ */, ""); print "      " $0; err = 0 }
    /^ +\+ +"/ { sub(/^ +\+ +/, ""); print "      " $0 }' "$1"
}
# The titles of the tests a Playwright log has as failed so far ("frames phone-board").
failed_names() { sed -n 's/^ *✘ *[0-9]* e2e-motion\/[^ ]* › \(.*\) ([0-9.]*[a-z]*)$/\1/p' "$1"; }
# A shard's verdict after its rerun alone ($1 its exit, $2 the first pass's log, $3 the rerun's):
# packages/release `gate`, the release gate's rule (dev/gate.sh): red only for tests that failed
# alone too and aren't in the quarantine. Sets VERDICT (the gate's rc; $1 if it didn't run) and
# VFLAKY (failed first, passed alone), and adds its quarantined count to QUARANTINED.
# GATE_QUARANTINE: another list (packages/release android-smoke.test.ts).
verdict() {
  local out v q f
  out=$(node "$REPO/packages/release/src/cli.ts" gate "$1" "$2" "$3" 2>&1)
  grep -E '^QUARANTINE(D \(|:)' <<< "$out"
  v=$(sed -n 's/^rc=//p' <<< "$out")
  q=$(sed -n 's/^quarantined=//p' <<< "$out")
  f=$(sed -n 's/^flaky=//p' <<< "$out")
  [ -n "$v" ] || echo "--- the gate's verdict didn't run, the rerun's exit stands: $out"
  VERDICT=${v:-$1}
  VFLAKY=${f:-0}
  QUARANTINED=$((QUARANTINED + ${q:-0}))
}
# What the phone's link did during a pass, a line whenever it changes (watch-*.log): once
# shard 2's first test lost its browser 10 s in and the rest found no adb reverse, and the log
# didn't say whether the emulator, adbd or memory went. When the emulator's process goes, it
# writes crash.txt (the time, then the tests failed before it, from the pass's log $1) and stops
# this container's adb server: Playwright's link to the phone dies with it, so the running test
# fails now, not at its timeout (once 6 min, then the next three failed at once anyway).
watch() {
  local last= now oom0 oom up=
  oom0=$(sed -n 's/^oom_kill //p' /sys/fs/cgroup/memory.events 2>/dev/null)
  while :; do
    oom=$(sed -n 's/^oom_kill //p' /sys/fs/cgroup/memory.events 2>/dev/null)
    now="state=$(timeout 5 adb -s $SERIAL get-state 2>&1 | tr -d '\r' | tr '\n' ' ')"
    now="$now reverse=$(timeout 5 adb -s $SERIAL reverse --list 2>/dev/null | grep -c 'tcp:8080 tcp:8080')"
    now="$now emulator=$( [ -n "$EMU_PID" ] && kill -0 "$EMU_PID" 2>/dev/null && echo up || echo gone)"
    now="$now oom_kills=$((${oom:-0} - ${oom0:-0}))"
    [ "$now" != "$last" ] && echo "$(date +%T) $now mem=$(($(cat /sys/fs/cgroup/memory.current 2>/dev/null || echo 0) / 1048576)) MB"
    last=$now
    if [[ $now == *emulator=up* ]]; then
      up=1
    elif [ -n "$up" ]; then
      { date +%T; failed_names "$1"; } > crash.txt
      adb kill-server >/dev/null 2>&1
      up=
    fi
    sleep 2
  done
}
# The phone's side of a failed pass: the link's changes, and what Android logged about adbd, memory
# and crashes (not waiting for a phone that's gone: adb would, for good).
diagnose() {
  echo "--- the phone's link during the pass ($1):"; cat "$1"
  echo "--- the phone's log (adbd, low memory, crashes):"
  timeout 20 adb -s $SERIAL logcat -d -b main,system,crash 2>/dev/null |
    grep -iE 'adbd|lowmemorykiller|lmkd|fatal|crash|has died|anr in' | tail -25
}
# What a failed run left (Playwright's error contexts, the frames) and the phone's whole log, in
# motion-results/failed/<$1>: the next run empties Playwright's folder and boots another phone, and
# a flaky test's only evidence went with them (AGvzrtMO). ci.yml uploads it.
keep() {
  local to=motion-results/failed/$1 n=1 d
  while [ -e "$to" ]; do n=$((n + 1)) to=motion-results/failed/$1-$n; done
  mkdir -p "$to"
  for d in .playwright card-frames keyboard-card; do
    [ ! -d "motion-results/$d" ] || cp -a "motion-results/$d" "$to/${d#.}"
  done
  # (A phone that's gone has no log, and adb would wait for it.)
  if alive; then timeout 20 adb -s $SERIAL logcat -d > "$to/logcat.txt" 2>&1; fi
  return 0
}
# One pass of Playwright on the phone: watched into $1, its output (tee'd by the caller) in $2.
run() {
  local log=$1 out=$2 crasher=
  shift 2
  rm -f crash.txt
  watch "$out" > "$log" 2>&1 &
  local w=$!
  if [ -n "${GATE_CRASH_AFTER:-}" ]; then
    (sleep "$GATE_CRASH_AFTER"; echo "--- GATE_CRASH_AFTER: the emulator segfaults now"; kill -SEGV "$EMU_PID") &
    crasher=$!
    GATE_CRASH_AFTER=
  fi
  MOTION_ANDROID=$SERIAL MOTION_ANDROID_PKG=$BROWSER MOTION_ANDROID_REVERSE=8080 MOTION_WORKERS=1 \
    pnpm exec playwright test -c playwright.motion.config.ts e2e-motion/card-frames.spec.ts \
    e2e-motion/keyboard-card.spec.ts ${GREP:+--grep "$GREP" --pass-with-no-tests} --repeat-each "$REPEAT" "$@"
  local rc=$?
  [ -n "$crasher" ] && kill $crasher 2>/dev/null
  kill $w 2>/dev/null
  wait $w 2>/dev/null
  [ "$rc" -eq 0 ] || keep "$(basename "$log" .log)"
  return $rc
}
# A pass, carried on with what's left on a fresh emulator when the emulator crashed in it (twice at
# most). Its output ends in $2 (the last part's); CRASHED_FLAKY counts the tests that had failed
# before a crash and passed after it, CRASHES the crashes, for the summary.
pass() {
  local log=$1 out=$2 rc before crashes=0
  shift 2
  run "$log" "$out" "$@" 2>&1 | tee "$out"
  rc=${PIPESTATUS[0]}
  while [ "$rc" -ne 0 ] && [ -s crash.txt ] && [ "$crashes" -lt 2 ]; do
    crashes=$((crashes + 1))
    CRASHES=$((CRASHES + 1))
    before=$(sed 1d crash.txt)
    echo "--- the emulator crashed at $(sed -n 1p crash.txt) (not the app); the phone's link ($log):"
    cat "$log"
    echo "--- emulator.log:"; tail -40 emulator.log
    echo "--- failed before the crash: ${before:-none}; the rest goes on on a fresh emulator"
    boot && reach || return 1
    run "$log" "$out" --last-failed 2>&1 | tee "$out"
    rc=${PIPESTATUS[0]}
    # Failed before the crash, passed after it: flaky as any other.
    while IFS= read -r t; do
      [ -n "$t" ] && ! failed_names "$out" | grep -qxF "$t" && CRASHED_FLAKY=$((CRASHED_FLAKY + 1))
    done <<< "$before"
  done
  return "$rc"
}

# Sourced (android-smoke.test.ts): only the functions.
if (return 0 2>/dev/null); then return 0; fi
adb start-server >/dev/null 2>&1
RC=0
FLAKY=0
QUARANTINED=0
CRASHES=0
CRASHED_FLAKY=0
SUMMARY=""
for shard in ${SHARD:-$(seq "$SHARDS")}; do
  boot && reach || exit 1
  [ "$shard" = 1 ] && [ "${GATE_DROP_REVERSE:-}" = 1 ] &&
    { echo "--- GATE_DROP_REVERSE: no adb reverse for shard 1's first pass"; adb -s $SERIAL reverse --remove-all; }
  pass "watch-$shard.log" "run-$shard.log" --shard="$shard/$SHARDS"
  rc=$?
  if [ "$rc" -ne 0 ]; then
    diagnose "watch-$shard.log"
    echo "--- shard $shard: failed in the first pass:"
    failures "run-$shard.log"
    SUMMARY="$SUMMARY"$'\n'"shard $shard, first pass:"$'\n'"$(failures "run-$shard.log")"
    # Again on a fresh emulator: the shard's has grown while it played, and once the 7 GB
    # limit killed it a few seconds into the rerun (6SDshiW2). If it dies in the rerun anyway,
    # that was no second chance: boot once more and run them again.
    for _ in 1 2; do
      echo "--- shard $shard: failed ones again, on a fresh emulator"
      boot && reach || exit 1
      pass "rewatch-$shard.log" "rerun-$shard.log" --last-failed
      rc=$?
      [ "$rc" -eq 0 ] || diagnose "rewatch-$shard.log"
      [ "$rc" -eq 0 ] || alive && break
      echo "--- the emulator died in the rerun"
    done
    n=$(sed -n 's/^  \([0-9]*\) failed$/\1/p' "run-$shard.log" | sed -n 1p)
    if [ "$rc" -eq 0 ]; then
      FLAKY=$((FLAKY + ${n:-0}))
      SUMMARY="$SUMMARY"$'\n'"shard $shard, again alone: passed (flaky)"
    elif verdict "$rc" "run-$shard.log" "rerun-$shard.log" && [ "$VERDICT" -eq 0 ]; then
      rc=0
      FLAKY=$((FLAKY + VFLAKY))
      SUMMARY="$SUMMARY"$'\n'"shard $shard, again alone: red, but quarantined (doesn't gate)"$'\n'"$(failures "rerun-$shard.log")"
    else
      SUMMARY="$SUMMARY"$'\n'"shard $shard, again alone: RED"$'\n'"$(failures "rerun-$shard.log")"
    fi
  fi
  [ "$rc" -ne 0 ] && RC=$rc
done
stop
FLAKY=$((FLAKY + CRASHED_FLAKY))
[ "$CRASHES" -gt 0 ] && SUMMARY="$SUMMARY"$'\n'"the emulator crashed $CRASHES time(s); the passes went on on a fresh one"
[ -n "$SUMMARY" ] && echo "--- android summary:$SUMMARY"
echo "FLAKY $FLAKY"
echo "QUARANTINED $QUARANTINED"
exit "$RC"
