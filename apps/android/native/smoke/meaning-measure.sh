#!/usr/bin/env bash
# Search by meaning on an emulator, measured (rOhEQvBu; .github/workflows/native-meaning-measure.yml,
# started by hand, not a gate): the app's cold start with it off and on, its memory before, while and
# after it reads a large account's tasks, after a search and after the model is let go, on a phone
# with 2 GB of RAM (SMOKE_RAM), and where the app connects meanwhile: only the test server, and
# nowhere at all in a local profile. Numbers only: it fails on a crash, a hang or a kill for memory
# of the app, or when it can't get as far as measuring, never on a size or a time.
#
#   meaning-measure.sh <apk> <model dir> <out>
#
# <model dir>: the model's files as the app keeps them, each named by its SHA-256 (the ones
# crates/ensydo-core/src/meaning/model.rs pins; checked here). They're put on the phone as root
# where the app's own download would leave them: nothing is downloaded, from anywhere.
# Env: smoke.sh's (SMOKE_CLI, SMOKE_HOST_SERVER, SMOKE_APP_SERVER), lib.sh's (SMOKE_RAM, SMOKE_IMAGE…),
# MEANING_RUNS (cold starts each way, 5), MEANING_TASKS ("heavy": ../inspect/seed.sh's account of
# years, or a number of tasks), MEANING_INDEX_MINUTES (how long the reading may take, 45) and
# MEANING_LOCAL (0: no local profile part).
set -euo pipefail
APK=${1:?usage: meaning-measure.sh <apk> <model dir> <out>}
MODEL=$(cd "${2:?usage: meaning-measure.sh <apk> <model dir> <out>}" && pwd)
OUT=${3:?usage: meaning-measure.sh <apk> <model dir> <out>}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
runs=${MEANING_RUNS:-5}
tasks=${MEANING_TASKS:-heavy}
cap=$((${MEANING_INDEX_MINUTES:-45} * 60))
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
# shellcheck source=../inspect/seed.sh
. "$SMOKE/../inspect/seed.sh"
meaning=(python3 -I "$SMOKE/meaning.py")
results=$OUT/results.tsv # what was measured: "<what>\t<value>" per line
memory=$OUT/memory.tsv   # one line per sample
printf 'what\tvalue\n' > "$results"
printf 'moment\tseconds\tpid\tpss_kb\trss_kb\tnative_heap_pss_kb\tvm_rss_kb\tvm_hwm_kb\n' > "$memory"
note() {
  printf '%s\t%s\n' "$1" "$2" >> "$results"
  echo "$1: $2"
}
data=/data/user/0/$PKG
model_dir=$data/no_backup/meaning-model

# The model's files: those model.rs pins, each here under its SHA-256 and with its size.
files=()
while read -r role sha size; do
  [ -f "$MODEL/$sha" ] || { echo "the model's $role ($sha) isn't in $MODEL" >&2; exit 1; }
  [ "$(stat -c %s "$MODEL/$sha")" = "$size" ] && [ "$(sha256sum "$MODEL/$sha" | cut -d' ' -f1)" = "$sha" ] ||
    { echo "the model's $role in $MODEL isn't the one model.rs pins" >&2; exit 1; }
  files+=("$sha")
done < <("${meaning[@]}" model-files "$SMOKE/../../../../crates/ensydo-core/src/meaning/model.rs")
[ "${#files[@]}" -ge 2 ] || { echo "model.rs names no model files" >&2; exit 1; }

app_pid() { adb shell pidof "$PKG" 2> /dev/null | tr -d '\r' || true; }
back() { adb shell input keyevent KEYCODE_BACK; sleep 1; }
# Scrolls down until the node $1 shows (not under the bar at the bottom), then taps it.
reach() {
  local at size height
  size=$(adb shell wm size | sed -n 's/.*: *\([0-9]*\)x\([0-9]*\).*/\1 \2/p' | tail -1)
  height=${size#* }
  for _ in $(seq 1 15); do
    dump > "$OUT/ui.xml"
    at=$(python3 "$SMOKE/uifind.py" "$OUT/ui.xml" "$1")
    if [ -n "$at" ] && [ "${at#* }" -lt $((height * 85 / 100)) ]; then
      # shellcheck disable=SC2086 # "x y"
      adb shell input tap $at
      return 0
    fi
    adb shell input swipe $((${size% *} / 2)) $((height * 70 / 100)) $((${size% *} / 2)) $((height * 40 / 100)) 300
    sleep 1
  done
  echo "not reached by scrolling: $1" >&2
  cp "$OUT/ui.xml" "$OUT/ui-missing.xml"
  return 1
}
# Scrolls back to the page's top.
top() {
  local size
  size=$(adb shell wm size | sed -n 's/.*: *\([0-9]*\)x\([0-9]*\).*/\1 \2/p' | tail -1)
  for _ in $(seq 1 8); do
    adb shell input swipe $((${size% *} / 2)) $((${size#* } * 30 / 100)) $((${size% *} / 2)) $((${size#* } * 80 / 100)) 200
  done
  sleep 1
}
# Back to the main screens (Search's button on the bar), from a sheet or Settings.
# Back only on a dump that shows the app elsewhere: while the app is busy (a cold start,
# the reading) uiautomator often gets no dump at all, and Back there would close the app.
home() {
  local backs=0
  for _ in $(seq 1 30); do
    dump > "$OUT/ui.xml"
    if ! grep -q '<hierarchy' "$OUT/ui.xml"; then
      sleep 1
      continue
    fi
    if ! grep -qF "package=\"$PKG\"" "$OUT/ui.xml"; then
      echo "the app isn't on screen" >&2
      return 1
    fi
    grep -q 'resource-id="nav-search"' "$OUT/ui.xml" && ! grep -q 'resource-id="open-settings"\|resource-id="settings-' "$OUT/ui.xml" && return 0
    [ "$backs" -lt 6 ] || break
    back
    backs=$((backs + 1))
  done
  echo "the main screens didn't come back" >&2
  return 1
}
settings() {
  home && tap nav-browse && tap account-open && tap open-settings && sleep 1
}
# Settings › Assist & search, where search by meaning says how far it is.
open_ai() {
  settings && reach settings-section-ai && sleep 1
}
status() {
  dump > "$OUT/ui-status.xml"
  "${meaning[@]}" ui-status "$OUT/ui-status.xml"
}

# One memory sample of the app's process: dumpsys meminfo's PSS and RSS, /proc's VmRSS and VmHWM.
sample() {
  local pid what=$1 m s file
  file=$OUT/samples/${what//[^A-Za-z0-9]/-}
  mkdir -p "$OUT/samples"
  pid=$(app_pid)
  [ -n "$pid" ] || { echo "$what: the app isn't running" >&2; return 1; }
  device dumpsys meminfo "$pid" > "$file.meminfo"
  device cat "/proc/$pid/status" > "$file.status" || true
  m=$("${meaning[@]}" meminfo "$file.meminfo")
  s=$("${meaning[@]}" proc-status "$file.status")
  printf '%s\t%s\t%s\t%s\t%s\n' "$what" "$SECONDS" "$pid" "${m// /$'\t'}" "${s// /$'\t'}" >> "$memory"
}
# Forgets the process's peak RSS (VmHWM) so far, so the next sample's is the peak from here.
peak_from_here() { device "echo 5 > /proc/$(app_pid)/clear_refs" || echo "the peak RSS couldn't be reset" >&2; }

# $2 cold starts named $1: force-stop, start, the first screen's time (MainActivity's EnsydoStart
# line, as smoke.sh) and am start -W's TotalTime, in ms.
cold_starts() {
  local i pid ms total
  for i in $(seq 1 "$2"); do
    adb shell am force-stop "$PKG"
    sleep 2
    adb shell am start -W -n "$PKG/.MainActivity" > "$OUT/am-start-$1-$i.txt"
    total=$(sed -n 's/^TotalTime: *\([0-9]*\).*/\1/p' "$OUT/am-start-$1-$i.txt" | tr -d '\r')
    pid=$(app_pid)
    [ -n "$pid" ] || { echo "cold start $1 $i: the app isn't running" >&2; return 1; }
    ms=
    for _ in $(seq 1 60); do
      ms=$(adb logcat -d --pid="$pid" -s EnsydoStart:I | sed -n 's/.*listPainted \([0-9]*\) ms.*/\1/p' | head -1)
      [ -n "$ms" ] && break
      sleep 0.5
    done
    note "cold start, $1, run $i: first screen ms" "${ms:-?}"
    note "cold start, $1, run $i: am start TotalTime ms" "${total:-?}"
    sleep 8
  done
}

# Where the app connects: iptables counters on its uid (every packet; lo, the test server, anything
# else), and its sockets in /proc/net every second (which ends; a short connection can slip between).
uid=
net_setup() {
  uid=$(device stat -c %u "$data" | tr -d '\r')
  local t server=${SMOKE_APP_SERVER#http://}
  for t in iptables ip6tables; do
    device "$t" -w -N ensydo_meaning
    device "$t" -w -A ensydo_meaning -o lo -m owner --uid-owner "$uid" -j RETURN
    if [ "$t" = iptables ]; then
      device "$t" -w -A ensydo_meaning -d "${server%:*}" -p tcp --dport "${server##*:}" -m owner --uid-owner "$uid" -j RETURN
    fi
    device "$t" -w -A ensydo_meaning -m owner --uid-owner "$uid" -j RETURN
    device "$t" -w -I OUTPUT 1 -j ensydo_meaning
  done
}
watching=
net_start() {
  device iptables -w -Z ensydo_meaning > /dev/null
  device ip6tables -w -Z ensydo_meaning > /dev/null
  (
    n=0
    while :; do
      n=$((n + 1))
      echo "#sample $n"
      # shellcheck disable=SC2016 # the device's shell expands $t
      device 'for t in tcp tcp6 udp udp6; do echo "== $t"; cat /proc/net/$t; done' || true
      sleep 1
    done
  ) > "$OUT/net-$1.txt" 2> /dev/null &
  watching=$!
}
# Says what the phase $1 saw. $2 "none": the app may connect nowhere at all (a local profile).
net_stop() {
  local v4 v6 lo server other ends
  kill "$watching" 2> /dev/null || true
  wait "$watching" 2> /dev/null || true
  watching=
  device iptables -w -L ensydo_meaning -v -n -x > "$OUT/iptables-$1.txt"
  device ip6tables -w -L ensydo_meaning -v -n -x > "$OUT/ip6tables-$1.txt"
  read -r -a v4 <<< "$("${meaning[@]}" ipt "$OUT/iptables-$1.txt")"
  read -r -a v6 <<< "$("${meaning[@]}" ipt "$OUT/ip6tables-$1.txt")"
  lo=$((v4[0] + v6[0]))
  server=${v4[2]}
  other=$((v4[4] + v6[2]))
  note "network, $1: packets to the test server ($SMOKE_APP_SERVER)" "$server"
  note "network, $1: packets on the phone itself (lo)" "$lo"
  note "network, $1: packets anywhere else" "$other"
  # The server the app was given: adb's tunnel when the sign-in had to take it (lib.sh).
  local want=("${SMOKE_APP_SERVER#http://}" "${app_server#http://}")
  [ "${2:-}" != none ] || want=()
  ends=$("${meaning[@]}" net "$OUT/net-$1.txt" "$uid" "${want[@]}" | tee "$OUT/net-$1-ends.txt") || true
  note "network, $1: sockets seen" "$(head -1 <<< "$ends")"
  # lo: adb's tunnel to the test server when the sign-in had to take it (lib.sh), else nothing of ours.
  if { [ "${2:-}" = none ] && [ $((lo + server + other)) -gt 0 ]; } || [ "$other" -gt 0 ] ||
    grep -q "NOT the test server" "$OUT/net-$1-ends.txt" ||
    { [ "$lo" -gt 0 ] && [[ $app_server != http://127.0.0.1:* ]]; }; then
    note "network, $1: only where it may" "NO"
    echo "::warning::search by meaning, $1: the app connected somewhere else (net-$1-ends.txt)"
  else
    note "network, $1: only where it may" "yes"
  fi
}

# The model, put where the app's download leaves it: no_backup/meaning-model/<sha256>, the app's own
# files (its uid, its SELinux label). The release APK isn't debuggable, so as root.
place_model() {
  local f ctx
  uid=$(device stat -c %u "$data" | tr -d '\r')
  ctx=$(device ls -Zd "$data" | awk '{ print $1 }' | tr -d '\r')
  device mkdir -p "$model_dir"
  for f in "${files[@]}"; do
    adb push "$MODEL/$f" "/data/local/tmp/$f" > /dev/null
    device cp "/data/local/tmp/$f" "$model_dir/$f"
    device rm -f "/data/local/tmp/$f"
  done
  device chown -R "$uid:$uid" "$data/no_backup"
  device chmod 700 "$data/no_backup" "$model_dir"
  device chmod 600 "${files[@]/#/$model_dir/}"
  device chcon -R "$ctx" "$data/no_backup"
  device ls -laZ "$model_dir" | tee "$OUT/model-placed.txt"
  local n
  n=$(device ls "$model_dir" | tr -d '\r' | grep -cxE "$(IFS='|'; echo "${files[*]}")" || true)
  [ "$n" = "${#files[@]}" ] || { echo "the model's files aren't where the app looks" >&2; return 1; }
}

# Waits until the status reads ready, says how far it got every 10 s, and samples the memory every
# ~3 s meanwhile ($1: the samples' name). Its answer: the status it ended at. The runner starts
# 5 s after the app (MeaningTiming.start) and says "Off" until then, so only a status 30 s on counts
# as where it stopped.
watch_reading() {
  local what=$1 begin=$SECONDS end=$((SECONDS + cap)) pid was st=unknown last=0 unknowns=0
  was=$(app_pid)
  while [ "$SECONDS" -lt "$end" ]; do
    pid=$(app_pid)
    # (adb drops now and then: ask again before calling the process gone.)
    [ -n "$pid" ] || { sleep 2; pid=$(app_pid); }
    if [ "$pid" != "$was" ]; then
      echo "the app's process changed while reading ($was to ${pid:-none})" >&2
      st="process-gone"
      break
    fi
    sample "while $what" || true
    if [ $((SECONDS - last)) -ge 10 ]; then
      last=$SECONDS
      st=$(status)
      echo "$(date +%T) $st" >> "$OUT/reading-$what.txt"
      [ "$st" != ready ] || break
      [ $((SECONDS - begin)) -lt 30 ] || case $st in failed* | off | low-memory | unavailable | absent | downloading) break ;; esac
      # unknown for a minute in a row: Settings isn't on screen any more, so no status will come.
      # (One alone is nothing: a busy app often gives uiautomator no dump at all.)
      if [ "$st" = unknown ]; then unknowns=$((unknowns + 1)); else unknowns=0; fi
      [ "$unknowns" -lt 6 ] || break
    fi
    sleep 3
  done
  echo "$st"
}
# The peak of the samples named $1: PSS and RSS from dumpsys, the last VmHWM (the peak RSS).
peaks() {
  awk -F'\t' -v w="$1" '$1 == w {
      if ($4 ~ /^[0-9]+$/ && $4 + 0 > p) p = $4 + 0; if ($5 ~ /^[0-9]+$/ && $5 + 0 > r) r = $5 + 0; if ($8 != "?") h = $8; n++
    } END { printf "%s %s %s %s\n", p + 0, r + 0, (h == "" ? "?" : h), n + 0 }' "$memory"
}

# A search that should find tasks by meaning ($1), timed to the Related heading (the screen is
# read by dumps, a second or two each: coarse). Leaves Search open.
search() {
  local start found=
  home
  tap nav-search
  tap search-field
  fill search-input "$1"
  start=$SECONDS
  for _ in $(seq 1 30); do
    dump > "$OUT/ui.xml"
    grep -q 'text="Related"' "$OUT/ui.xml" && found=1 && break
    sleep 1
  done
  shot "search-$2"
  note "search \"$1\" ($2): Related showed after s" "${found:+$((SECONDS - start))}${found:-never (in 30 s)}"
  hide_keyboard
}

watcher='' seeding=''
finish() {
  local code=$? found
  [ -z "$watching" ] || kill "$watching" 2> /dev/null || true
  [ -z "$watcher" ] || kill "$watcher" 2> /dev/null || true
  [ -z "$seeding" ] || kill "$seeding" 2> /dev/null || true
  adb logcat -d -b main,system,crash,events -v threadtime > "$OUT/logcat.txt" 2> /dev/null || true
  shot zz-last 2> /dev/null || true
  touch "$OUT/logcat.txt" "$OUT/logcat-live.txt"
  # Both: the live one has what the device's buffer lost, the last dump what came after adb dropped.
  found=$({
    "${meaning[@]}" crashes "$OUT/logcat-live.txt" "$PKG" || true
    "${meaning[@]}" crashes "$OUT/logcat.txt" "$PKG" || true
  } | sort -u)
  if [ -n "$found" ]; then
    echo "the app crashed, hung or was killed for memory:"
    echo "$found" | head -40
    grep -A 30 "FATAL EXCEPTION" "$OUT/logcat.txt" | head -60 || true
    note "crashes, hangs and kills for memory: log lines" "$(wc -l <<< "$found")"
    code=1
  else
    note "crashes, hangs and kills for memory: log lines" 0
  fi
  report "$code"
  adb emu kill > /dev/null 2>&1 || true
  exit "$code"
}
# summary.md (and the job's summary): every measured line, then the memory samples' table.
report() {
  {
    echo "## Search by meaning on the emulator ($([ "$1" = 0 ] && echo "ran through" || echo "stopped early or crashed"))"
    echo
    echo "Numbers only, nothing here has a limit. results.tsv, memory.tsv, the logcat and screenshots are in the artifact."
    echo
    echo "| what | value |"
    echo "| --- | --- |"
    tail -n +2 "$results" | sed 's/|/\\|/g; s/^/| /; s/\t/ | /; s/$/ |/'
    echo
    echo "### Memory (kB)"
    echo
    echo "| moment | pss | rss | native heap pss | VmRSS | VmHWM (peak RSS) |"
    echo "| --- | --- | --- | --- | --- | --- |"
    awk -F'\t' 'NR > 1 && $1 !~ /^while / { printf "| %s | %s | %s | %s | %s | %s |\n", $1, $4, $5, $6, $7, $8 }' "$memory"
  } > "$OUT/summary.md"
  [ -z "${GITHUB_STEP_SUMMARY:-}" ] || cat "$OUT/summary.md" >> "$GITHUB_STEP_SUMMARY"
}

# 1. The account (in the background while the emulator boots), the phone, the app.
new_account
(
  if [ "$tasks" = heavy ]; then heavy; else bulk "$tasks" 40; fi
  # Tasks a search by meaning should find without their words.
  "${cli[@]}" add "Call the dentist about the aching molar"
  "${cli[@]}" add "Take the car to the garage, the brakes squeak"
  "${cli[@]}" add "Steuererklärung abgeben"
  "${cli[@]}" add "Meaning measure"
) > "$OUT/seed.log" 2>&1 &
seeding=$!
trap finish EXIT
boot_emulator
as_root
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
install_app "$APK"
compile
# The whole log as it comes (its buffer would wrap in a run this long), again when adb drops.
(while :; do adb logcat -b main,system,crash,events -v threadtime -T 1 || true; sleep 1; done) > "$OUT/logcat-live.txt" 2> /dev/null &
watcher=$!
note "phone: RAM (MemTotal)" "$(device cat /proc/meminfo | sed -n 's/^MemTotal: *//p' | tr -d '\r')"
note "phone: emulator -memory (MB)" "${SMOKE_RAM:-as the AVD has it}"
note "phone: ro.config.low_ram" "$(device getprop ro.config.low_ram | tr -d '\r')"
note "phone: Android API" "$(api)"
note "phone: CPUs" "$(device nproc | tr -d '\r')"
wait "$seeding" || { echo "the account's seed failed:" >&2; tail -40 "$OUT/seed.log" >&2; exit 1; }
seeding=

# 2. Signed in, search by meaning off (the developer switch): cold starts and memory.
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
sign_in "" "Meaning measure"
sleep 30
sample "off, signed in"
cold_starts off "$runs"
sleep 20
sample "off, after the cold starts"

# 3. The model where the app keeps it, and the developer switch on (Settings › About's version five
# times, then Developer); it's read when the app starts, so the app starts again after it.
adb shell am force-stop "$PKG"
place_model
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
see "Meaning measure" 120
settings
reach settings-section-about
sleep 1
unlocked=
for _ in 1 2 3; do
  dump > "$OUT/ui.xml"
  at=$(python3 "$SMOKE/uifind.py" "$OUT/ui.xml" about-version)
  # Five taps within 2 s: in one shell on the device, so they come quickly (as inspect.sh's).
  [ -z "$at" ] || device "$(for _ in 1 2 3 4 5; do printf 'input tap %s;' "$at"; done)"
  sleep 2
  back
  reach settings-section-developer && unlocked=1 && break
  top
  reach settings-section-about
  sleep 1
done
[ -n "$unlocked" ] || { echo "Settings › Developer didn't show" >&2; exit 1; }
sleep 1
reach dev-meaning
sleep 2
shot developer-switch
grep -q '>meaning<' <<< "$(device cat "$data/shared_prefs/developer.xml")" ||
  { echo "the developer switch for search by meaning didn't turn on" >&2; exit 1; }

# 4. It reads the account's tasks: memory before, while (every ~3 s) and after, and where it connects.
net_setup
adb shell am force-stop "$PKG"
sleep 2
net_start reading
started=$SECONDS
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
sample "on, before reading (just started)"
peak_from_here
open_ai
shot reading
st=$(watch_reading reading)
note "reading the tasks: status at the end" "$st"
note "reading the tasks: seconds from the cold start" "$((SECONDS - started))"
note "reading the tasks: last progress seen (done of total)" "$(sed -n 's/.* indexing //p' "$OUT/reading-reading.txt" | tail -1)"
shot read
read -r p r h n <<< "$(peaks "while reading")"
note "reading the tasks: samples" "$n"
note "reading the tasks: peak PSS kB (sampled)" "$p"
note "reading the tasks: peak RSS kB (sampled)" "$r"
note "reading the tasks: peak RSS kB (VmHWM)" "$h"
sample "on, after reading"
net_stop reading
[ "$st" = ready ] || { echo "search by meaning didn't get ready: $st" >&2; exit 1; }

# 5. The model let go after 30 s unused (MeaningTiming.idle), then a search loads it again.
sleep 45
sample "on, model let go (45 s after reading)"
net_start search
peak_from_here
search "tooth doctor" first
sample "on, after a search"
search "vehicle repair" second
search "Steuern zahlen" third
note "the first search: peak RSS kB (VmHWM, from before it)" "$(peaks "on, after a search" | cut -d' ' -f3)"
home || true
sample "on, after three searches"
sleep 45
sample "on, model let go (45 s after the searches)"
net_stop search

# 6. Cold starts with it on (the tasks read, the model on the phone).
cold_starts on "$runs"
sleep 20
sample "on, after the cold starts"

# 7. A local profile (no account, no server): it reads and searches without a single connection.
local_profile() {
  tap nav-browse
  tap account-open
  tap logout
  tap logout-ask-confirm
  for _ in $(seq 1 30); do
    dump > "$OUT/ui.xml"
    grep -q 'resource-id="start-go"' "$OUT/ui.xml" && break
    if grep -q 'resource-id="logout-confirm"' "$OUT/ui.xml"; then tap logout-confirm; fi
    sleep 1
  done
  tap start-go || return 1
  sleep 3
  local t
  for t in "Call the dentist about the aching molar" "Take the car to the garage, the brakes squeak" "Buy oat milk"; do
    tap new-task && fill new-task-input "$t" && tap new-task-save && see "$t" 30 || return 1
  done
  adb shell am force-stop "$PKG"
  [ "$(device ls "$model_dir" | tr -d '\r' | grep -c .)" -ge "${#files[@]}" ] || place_model || return 1
  net_start local
  adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
  sleep 3
  open_ai || return 1
  # Three tasks: minutes at most (and not the whole cap when the switch didn't outlast the log-out).
  cap=600
  st=$(watch_reading local)
  note "local profile: status" "$st"
  [ "$st" = ready ] || return 1
  sleep 5
  search "tooth doctor" local
  home || true
  sample "local profile, after a search"
  net_stop local none
}
if [ "${MEANING_LOCAL:-1}" != 0 ]; then
  if ! local_profile; then
    [ -z "$watching" ] || net_stop local none
    note "local profile" "not measured: the steps didn't go through (screenshot zz-last, ui-missing.xml)"
  fi
fi
echo "search by meaning: measured"
