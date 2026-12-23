#!/usr/bin/env bash
# Looks at the real native app: boots the emulator, signs in to a seeded account and runs a list of
# steps (tap, type, a held finger, Back with its progress, recordings), leaving screenshots, UI
# trees and video in <out>. Animations run at their real length. How to use it: README.md here.
#   apps/android/native/inspect/inspect.sh <apk> <out dir>
# Env: smoke.sh's (SMOKE_CLI, SMOKE_HOST_SERVER, SMOKE_APP_SERVER), and
#   INSPECT_SCRIPT  a file of steps/ without its ending (default: tour), or
#   INSPECT_STEPS   the steps themselves, separated by new lines or " ;; "
#   INSPECT_TASKS   this many more tasks in the account (seed.sh)
#   INSPECT_THEME light|dark, INSPECT_FONT (1.0), INSPECT_LANGUAGE (en, de)
# A step is data: words.py splits it into words and checks each, and no shell ever runs it.
set -euo pipefail
INSPECT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
APK=$1
OUT=$2
mkdir -p "$OUT"
# shellcheck source=../smoke/lib.sh
. "$INSPECT/../smoke/lib.sh"
# shellcheck source=seed.sh
. "$INSPECT/seed.sh"
# shellcheck source=cold.sh
. "$INSPECT/cold.sh"

script=${INSPECT_SCRIPT:-tour}
theme=${INSPECT_THEME:-light}
font=${INSPECT_FONT:-1.0}
language=${INSPECT_LANGUAGE:-en}
[[ $script =~ ^[a-z0-9-]+$ ]] || { echo "not a script name: $script" >&2; exit 2; }
[[ $theme =~ ^(light|dark)$ ]] || { echo "not a theme: $theme" >&2; exit 2; }
[[ $font =~ ^[0-9](\.[0-9]+)?$ ]] || { echo "not a font size: $font" >&2; exit 2; }
[[ ${INSPECT_TASKS:-0} =~ ^[0-9]{1,5}$ ]] || { echo "not a number of tasks: $INSPECT_TASKS" >&2; exit 2; }
[[ $language =~ ^[a-z]{2}$ ]] || { echo "not a language: $language" >&2; exit 2; }
steps="$OUT/steps.txt"
if [ -n "${INSPECT_STEPS:-}" ]; then
  printf '%s\n' "${INSPECT_STEPS// ;; /$'\n'}" > "$steps"
else
  [ -f "$INSPECT/steps/$script.steps" ] || { echo "no steps/$script.steps; there are:" >&2; ls "$INSPECT/steps" >&2; exit 2; }
  cp "$INSPECT/steps/$script.steps" "$steps"
fi
python3 "$INSPECT/words.py" "$steps" expand > "$steps.all" || { cat "$steps.all" >&2; exit 2; }
mv "$steps.all" "$steps"
# Before the emulator boots: a mistyped step costs seconds, not a round.
python3 "$INSPECT/words.py" "$steps" >&2 || exit 2

shots=0     # numbers the files in the order they were taken
failed=0
x=0 y=0     # where the finger was last, px
down=       # set while the finger is down
edge=       # the side a held Back gesture came from
recording=  # the running recording's name
measuring=  # the name of the stretch `frames` measures
profiling=  # and of the one `profile` records
talking=    # set while TalkBack is on
access_ready=

set_theme() { device cmd uimode night "$([ "$1" = dark ] && echo yes || echo no)" > /dev/null; }
set_font() { device settings put system font_scale "$1"; }
set_language() { device cmd locale set-app-locales "$PKG" --locales "$1"; }
# The screen's size in dp ("915x411": this phone on its side), or the phone's own again.
set_screen() {
  if [ "$1" = phone ]; then
    device wm size reset
  else
    device wm size "$((${1%x*} * dpi / 160))x$((${1#*x} * dpi / 160))"
  fi
  measure
}
# The phone really turned, with what then sits at its sides: a camera hole and the three buttons.
turn() {
  local hole=com.android.internal.display.cutout.emulation.hole
  local buttons=com.android.internal.systemui.navbar.threebutton gestures=com.android.internal.systemui.navbar.gestural
  device settings put system accelerometer_rotation 0
  if [ "$1" = side ]; then
    device cmd overlay enable "$hole" && device cmd overlay enable-exclusive --category "$buttons" &&
      device settings put system user_rotation 1
  else
    device settings put system user_rotation 0 && device cmd overlay disable "$hole" &&
      device cmd overlay enable-exclusive --category "$gestures"
  fi || return 1
  sleep 2
  measure
  if [ "$1" = side ]; then local w=$width; width=$height height=$w; fi
}
# What places in per cent count from.
measure() {
  local size
  size=$(device wm size | tail -1 | grep -oE '[0-9]+x[0-9]+')
  width=${size%x*} height=${size#*x}
}
# As the launcher does it: Back on the first screen then leaves the app open behind the home screen, and does not end its activity.
open_app() { device am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n "$PKG/.MainActivity" > /dev/null; }

# Sets px and py to where $1 points (at.py), waiting up to $2 (15) s for it to be on the screen.
locate() {
  local at end=$((SECONDS + ${2:-15}))
  while :; do
    # A place on the screen needs no tree, and reading one waits for the app to be idle.
    if [[ $1 =~ ^[+-]?[0-9.]+%,[+-]?[0-9.]+%$ ]]; then echo > "$OUT/ui.xml"; else dump > "$OUT/ui.xml"; fi
    at=$(python3 "$INSPECT/at.py" "$OUT/ui.xml" "$width" "$height" "$x" "$y" "$1")
    [ -n "$at" ] && break
    [ "$SECONDS" -lt "$end" ] || { echo "not on the screen: $1"; return 1; }
    sleep 0.5
  done
  read -r px py <<< "$at"
}
# The finger moves to px,py over about $1 ms, in one shell on the device so the moves come quickly.
glide() {
  local n=$(($1 / 40)) i moves=
  [ "$n" -ge 2 ] || n=2
  [ "$n" -le 120 ] || n=120
  for i in $(seq 1 "$n"); do
    moves+="input motionevent MOVE $((x + (px - x) * i / n)) $((y + (py - y) * i / n));"
  done
  device "$moves"
  x=$px y=$py
}
press() { x=$px y=$py; device input motionevent DOWN "$x" "$y"; down=1; }
lift() { device input motionevent UP "$x" "$y"; down=; }
seconds() { awk -v ms="$1" 'BEGIN { print ms / 1000 }'; }
held() { [ -n "$down" ] || { echo "no finger is down"; return 1; }; }

# The screen as it is now; its UI tree too, unless a finger is down or a recording runs (reading
# the tree waits for the app to be idle, which a held gesture never is).
look() {
  local file
  shots=$((shots + 1))
  file=$(printf '%02d-%s' "$shots" "$1")
  shot "$file"
  [ -z "$down$recording$talking" ] || return 0
  dump > "$OUT/$file.xml"
  if [ -s "$OUT/$file.xml" ]; then
    python3 "$INSPECT/tree.py" "$OUT/$file.xml" "$dpi" > "$OUT/$file.txt"
  else
    echo "no UI tree for $file (the app wasn't idle)"
  fi
}
record() {
  case $1 in
    start)
      [ -z "$recording" ] || { echo "still recording $recording"; return 1; }
      recording=$2
      adb shell screenrecord --bit-rate 8000000 --time-limit 180 "/sdcard/$2.mp4" < /dev/null > "$OUT/screenrecord.log" 2>&1 &
      recorder=$!
      # It misses what happens before its encoder is up.
      sleep 1.5
      ;;
    stop)
      [ -n "$recording" ] || { echo "nothing is recording"; return 1; }
      local name=$recording
      recording=
      sleep 0.5
      device pkill -INT screenrecord || true
      wait "$recorder" || true
      sleep 1
      adb pull "/sdcard/$name.mp4" "$OUT/$name.mp4" > /dev/null || return 1
      # The video as pictures, for who can't play it: ten a second, in reading order,
      # without the ones where nothing moved.
      if command -v ffmpeg > /dev/null; then
        ffmpeg -nostdin -loglevel error -y -i "$OUT/$name.mp4" \
          -vf "fps=10,scale=270:-2,mpdecimate=hi=512:lo=200:frac=0.02,setpts=N/10/TB,tile=8x4:padding=6:color=gray" "$OUT/$name-frames-%02d.png" || return 1
      fi
      ;;
  esac
}

# Fingers on the touch screen itself (fingers.py): $1 ms, then a path for each.
fingers() { python3 "$INSPECT/fingers.py" "$width" "$height" "$@"; }
# Two fingers above and below $1, from $2 to $3 percent of the height apart, over $4 ms.
pinch() {
  local a=$((height * $2 / 200)) b=$((height * $3 / 200))
  locate "$1" && fingers "$4" "$px,$((py - a)):$px,$((py - b))" "$px,$((py + a)):$px,$((py + b))"
}
# TalkBack's actions of the app's nodes, read and run as TalkBack does (Access.java).
access() {
  if [ -z "$access_ready" ]; then
    local tools android
    tools=$(printf '%s\n' "$SDK"/build-tools/* | sort -V | tail -1)
    android=$(printf '%s\n' "$SDK"/platforms/android-*/android.jar | sort -V | tail -1)
    mkdir -p "$OUT/access" &&
      javac --release 17 -cp "$android" -d "$OUT/access" "$INSPECT/Access.java" &&
      "$tools/d8" --min-api 34 --lib "$android" --output "$OUT/access" "$OUT/access/Access.class" &&
      adb push "$OUT/access/classes.dex" /data/local/tmp/access.dex > /dev/null || return 1
    rm -r "$OUT/access"
    access_ready=1
  fi
  local words=() word
  for word in "$@"; do words+=("'${word//\'/\'\\\'\'}'"); done
  device "CLASSPATH=/data/local/tmp/access.dex:/system/framework/uiautomator.jar app_process /system/bin Access ${words[*]}"
}
TALKBACK=com.google.android.marvin.talkback
# TalkBack itself, by its own gestures. `uiautomator` switches it off while it reads the tree, so
# `shot` leaves the tree out while it's on.
talkback() {
  local mid=$((height / 2)) l=$((width / 4)) r=$((width * 3 / 4))
  case $1 in
    on)
      device pm path "$TALKBACK" > /dev/null || { echo "this emulator has no TalkBack"; return 1; }
      device pm grant "$TALKBACK" android.permission.POST_NOTIFICATIONS || true
      device settings put secure enabled_accessibility_services "$TALKBACK/.TalkBackService"
      device settings put secure accessibility_enabled 1
      talking=1
      sleep 5
      ;;
    off)
      device settings put secure enabled_accessibility_services '""'
      device settings put secure accessibility_enabled 0
      talking=
      sleep 1
      ;;
    next) fingers 120 "$l,$mid:$r,$mid" ;;
    previous) fingers 120 "$r,$mid:$l,$mid" ;;
    down) fingers 120 "$((width / 2)),$((height / 3)):$((width / 2)),$((height * 2 / 3))" ;;
    up) fingers 120 "$((width / 2)),$((height * 2 / 3)):$((width / 2)),$((height / 3))" ;;
    menu) fingers 300 "$l,$((height * 2 / 3)):$l,$((height / 3)):$((r + width / 8)),$((height / 3))" ;; # up, then right
    find) # a finger there: its frame has to be around it (a tap can get lost: three tries)
      locate "$2" || return 1
      local try
      for try in 1 2 3; do
        fingers 60 "$px,$py:$px,$py" || return 1
        sleep 1.5
        adb exec-out screencap | python3 "$INSPECT/framed.py" "$px" "$py" && return
      done
      echo "TalkBack finds nothing at $2"
      return 1 ;;
    to) # flicks on until its frame is around it
      locate "$2" || return 1
      local n=0 tx=$px ty=$py
      until adb exec-out screencap | python3 "$INSPECT/framed.py" "$tx" "$ty"; do
        [ $((n += 1)) -le 40 ] || { echo "TalkBack didn't get to $2"; return 1; }
        fingers 120 "$l,$mid:$r,$mid" || return 1
        sleep 1.5 # its frame is drawn a moment later
      done ;;
    activate) fingers 40 "$l,$mid:$l,$mid" again ;;
  esac
}

# What the app's threads have used of the processor so far (ns): "<name> <ns>" each, by id.
cpu_times() {
  device 'for t in /proc/'"$(app_pid)"'/task/*; do echo "${t##*/} $(cut -d" " -f1 $t/schedstat) $(cat $t/comm)"; done' 2> /dev/null | tr -d '\r'
}
app_pid() { adb shell pidof "$PKG" | tr -d '\r'; }
# The main thread's time for each frame between start and stop, and each thread's processor time (frames.py).
frames() {
  case $1 in
    start)
      [ -z "$measuring" ] || { echo "still measuring $measuring"; return 1; }
      as_root || return 1
      measuring=$2
      device dumpsys gfxinfo "$PKG" reset > /dev/null
      cpu_times > "$OUT/cpu-before.txt"
      ;;
    stop)
      [ -n "$measuring" ] || { echo "nothing is measured"; return 1; }
      local name=$measuring
      measuring=
      cpu_times > "$OUT/cpu-after.txt"
      device dumpsys gfxinfo "$PKG" framestats > "$OUT/framestats-$name.txt"
      python3 "$INSPECT/frames.py" "$name" "$OUT/framestats-$name.txt" "$OUT/cpu-before.txt" "$OUT/cpu-after.txt" | tee -a "$OUT/frames.txt"
      ;;
  esac
}
# What the app's busiest threads run between start and stop, by function (profile-<name>-<thread>.txt).
profile() {
  case $1 in
    start)
      [ -z "$profiling" ] || { echo "still profiling $profiling"; return 1; }
      as_root || return 1
      profiling=$2
      device simpleperf record -p "$(app_pid)" -e cpu-clock -f 2000 -g --duration 120 -o /data/local/tmp/app.data > "$OUT/simpleperf-$2.log" 2>&1 &
      profiler=$!
      sleep 1.5
      ;;
    stop)
      [ -n "$profiling" ] || { echo "nothing is profiled"; return 1; }
      local name=$profiling tid thread
      local report=(simpleperf report -i /data/local/tmp/app.data)
      profiling=
      device pkill -INT simpleperf || true
      wait "$profiler" || { tail -5 "$OUT/simpleperf-$name.log"; return 1; }
      device "${report[@]}" --sort comm,tid --percent-limit 1 > "$OUT/profile-$name-threads.txt" 2>&1 || return 1
      # The four busiest: the last column is the thread's id.
      while read -r tid thread; do
        device "${report[@]}" --tids "$tid" --children --sort symbol --percent-limit 0.7 > "$OUT/profile-$name-$thread-$tid.txt" 2>&1 || true
      done < <(tr -d '\r' < "$OUT/profile-$name-threads.txt" | awk '/^[0-9.]+%/ && n++ < 4 { print $NF, $2 }' | tr -c 'A-Za-z0-9 \n' _)
      # The mapping lies beside the APK (native-app.yml).
      local mapping
      mapping=$(dirname "$APK")/mapping.txt
      [ ! -f "$mapping" ] || python3 "$INSPECT/names.py" "$mapping" "$OUT/profile-$name"-*.txt
      ;;
  esac
}

# $2 (5) cold starts, a line each in starts.txt; the first after a kill isn't timed.
starts() {
  local line n
  leave && start || return 1
  for n in $(seq 1 "${2:-5}"); do
    leave
    start || return 1
    echo "$1 compiled $line" | tee -a "$OUT/starts.txt"
  done
}

# The person who shares a list with the account: their CLI, in a home of its own (in a subshell).
as_guest() { export XDG_CONFIG_HOME="$OUT/cli-home/guest"; }

# The CLI with these words; task:<title> stands for that task's id.
on_cli() {
  local words=() word
  for word in "$@"; do
    if [[ $word == task:* ]]; then
      word=$("${cli[@]}" ls --json | python3 "$INSPECT/task-id.py" "${word#task:}") || return 1
    fi
    [[ $word != email:* ]] || word=$(cat "$OUT/cli-home/${word#email:}/email")
    words+=("$word")
  done
  "${cli[@]}" "${words[@]}"
}

as_friend() { export XDG_CONFIG_HOME="$OUT/cli-home/$1"; }
friend() {
  local who=$1
  shift
  (as_friend "$who" && on_cli "$@")
}
joins() {
  as_friend "$1"
  mkdir -p "$XDG_CONFIG_HOME"
  ENSYDO_PASSWORD="Friend$RANDOM$RANDOM$RANDOM" "${cli[@]}" signup "$host_server" "$1-$RANDOM$RANDOM@example.test" < /dev/null > "$XDG_CONFIG_HOME/signup.txt"
  python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["email"])' "$XDG_CONFIG_HOME/ensydo/session.json" > "$XDG_CONFIG_HOME/email"
}
accepts() {
  as_friend "$1"
  local id
  id=$("${cli[@]}" invites | head -1 | cut -d' ' -f1)
  "${cli[@]}" accept "$id"
}
sql() { ENSYDO_IMAGE=x docker compose -p ensydo-native-smoke -f "$INSPECT/../smoke/compose.yaml" exec -T db psql -U ensydo -d ensydo -c "$1"; }

# Runs one step, its words checked by words.py.
step() {
  local verb=$1
  shift
  case $verb in
    tap) # several in one shell on the device, so they come quickly
      locate "$1" && device "$(for _ in $(seq "${2:-1}"); do printf 'input tap %s %s;' "$px" "$py"; done)" ;;
    aim) # found now, so that `tap +0%,+0%` reads no tree while `frames` measures
      locate "$1" && x=$px y=$py ;;
    hold) locate "$1" && press && sleep "$(seconds "${2:-700}")" && lift ;;
    finger)
      case $1 in
        down) locate "$2" && press ;;
        move) held && locate "$2" && glide "${3:-400}" ;;
        up) held && lift ;;
      esac ;;
    swipe) # a flick, with Android's own timing
      local from
      locate "$1" && from="$px $py" && x=$px y=$py && locate "$2" &&
        device input swipe "${from% *}" "${from#* }" "$px" "$py" "${3:-250}" && x=$px y=$py ;;
    pinch) pinch "$1" "$2" "$3" "${4:-600}" ;;
    actions) access list | tee "$OUT/actions-$1.txt" ;;
    act) access run "$1" ;;
    talkback) talkback "$@" ;;
    tasks) "${cli[@]}" ls --json > "$OUT/tasks-$1.json" ;; # as the account's other device has them
    back-start) # Back's gesture, held there for a look
      edge=${1:-left}
      local to=${2:-40}
      py=$((height * 55 / 100))
      if [ "$edge" = right ]; then px=$((width - 2)); else px=2; fi
      press
      if [ "$edge" = right ]; then px=$((width - 1 - (width - 1) * to / 100)); else px=$(((width - 1) * to / 100)); fi
      glide 400 ;;
    back-end) # cancel: back to its edge, then up
      held || return 1
      if [ "${1:-release}" = cancel ]; then
        if [ "$edge" = right ]; then px=$((width - 2)); else px=2; fi
        glide 300
      fi
      lift ;;
    back) device input keyevent KEYCODE_BACK ;;
    key) device input keyevent "KEYCODE_$1" ;;
    # adb's `input text` takes plain characters only; titles with others come from `other add`.
    type) device "input text '${1// /%s}'" ;;
    fill)
      local v=$2
      if [ "$v" = ACCOUNTKEY ]; then
        v=$(cat "$(find "$OUT/cli-home" -maxdepth 2 -name recovery-key | head -1)") && [ -n "$v" ] || return 1
      fi
      fill "$1" "${v//[[:space:]]/}" ;;
    see) locate "~$1" "${2:-30}" ;;
    wait) sleep "$(seconds "$1")" ;;
    shot) look "$1" ;;
    record) record "$@" ;;
    frames) frames "$@" ;;
    profile) profile "$@" ;;
    starts) starts "$@" ;;
    seed) bulk "$1" "${2:-40}" ;;
    theme) set_theme "$1" ;;
    font) set_font "$1" ;;
    language) set_language "$1" ;;
    screen) set_screen "$1" ;;
    turn) turn "$1" ;;
    app)
      case $1 in
        start) open_app ;;
        stop) device am force-stop "$PKG" ;; # the next start is cold
        compile) # its baseline profile, as a phone has it after a night (or from Google Play)
          compile && open_app ;;
        home) device input keyevent KEYCODE_HOME ;;
      esac ;;
    account)
      case $1 in
        again) sign_in "" Seeded ;;
        invited) # another person shares a list with the account
          (
            guest="guest-$(date +%s)-$RANDOM@example.test"
            as_guest
            mkdir -p "$XDG_CONFIG_HOME"
            ENSYDO_PASSWORD="Guest$RANDOM$RANDOM$RANDOM" "${cli[@]}" signup "$host_server" "$guest" < /dev/null &&
              "${cli[@]}" list add "Summer at the lake" &&
              "${cli[@]}" add "Book the cabin" --list "Summer at the lake" &&
              "${cli[@]}" share "Summer at the lake" "$email"
          ) ;;
        new) # signed out (tap logout): an account with nothing in it, and the app signed in to it
          export XDG_CONFIG_HOME="$OUT/cli-home/new"
          mkdir -p "$XDG_CONFIG_HOME"
          email="new-$(date +%s)-$RANDOM@example.test"
          "${cli[@]}" signup "$host_server" "$email" < /dev/null && sign_in "" Inbox ;;
      esac ;;
    other) on_cli "$@" ;; # the account's other device
    guest) (as_guest && on_cli "$@") ;; # the person who shared a list (`account invited`)
    ana | ben) friend "$verb" "$@" ;;
    friends) # Ana and Ben join the account's list
      (joins ana) && (joins ben) &&
        "${cli[@]}" share "$1" "$(cat "$OUT/cli-home/ana/email")" && "${cli[@]}" share "$1" "$(cat "$OUT/cli-home/ben/email")" &&
        (accepts ana) && (accepts ben) && "${cli[@]}" members "$1" ;;
    leaves) # as the app's Leave list asks the server
      (as_friend "$1" && "${cli[@]}" lists --json > "$OUT/leave-lists.json" &&
        python3 - "$XDG_CONFIG_HOME/ensydo/session.json" "$OUT/leave-lists.json" "$2" << 'PY'
import json, sys, urllib.request
s = json.load(open(sys.argv[1]))
l = next(x for x in json.load(open(sys.argv[2])) if x["name"] == sys.argv[3])
r = urllib.request.Request(f"{s['server']}/api/spaces/{l['id']}/members/{s['userId']}", method="DELETE", headers={"authorization": "Bearer " + s["token"]})
print("left:", urllib.request.urlopen(r).status)
PY
      ) ;;
    keys) # what the server holds for shared lists: people, rekey marks, records by key
      {
        sql "select m.space_id, count(*) people, s.rekey_at from space_members m join spaces s on s.id = m.space_id group by 1, 3 having count(*) > 1 or s.rekey_at is not null" &&
          sql "select r.space_id, r.key_id, count(*), max(r.seq) from records r where r.space_id in (select space_id from space_members group by 1 having count(*) > 1) group by 1, 2 order by 1, 4"
      } | tee "$OUT/keys-$1.txt" ;;
    state) # everything open and done, as the account's other device has it
      "${cli[@]}" lists --json > "$OUT/state-$1-lists.json" && "${cli[@]}" ls --all --json > "$OUT/state-$1.json" &&
        python3 -c 'import json,sys;print(len(json.load(open(sys.argv[1]))), "tasks")' "$OUT/state-$1.json" ;;
    special) . "$INSPECT/special.sh" ;;
    same) # the phone's stored records against the server's: ids, sequence numbers and keys
      local db; db=$(mktemp -d)
      adb pull "/data/data/$PKG/no_backup/." "$db" > /dev/null &&
        ENSYDO_IMAGE=x docker compose -p ensydo-native-smoke -f "$INSPECT/../smoke/compose.yaml" exec -T db psql -U ensydo -d ensydo -At -F ' ' \
          -c "select r.id, r.space_id, r.seq, r.key_id from records r join space_members m on m.space_id = r.space_id join users u on u.id = m.user_id where u.email = '$email'" > "$db/server.txt" &&
        python3 -I "$INSPECT/same.py" "$db/ensydo.db" "$db/server.txt" ;;
    pulled) # what the app saved under Downloads
      mkdir -p "$OUT/pulled-$1" && adb pull /sdcard/Download/. "$OUT/pulled-$1" > /dev/null && ls -l "$OUT/pulled-$1" ;;
    offline) # no network at all, and back
      if [ "$1" = on ]; then
        device cmd connectivity airplane-mode enable
      else
        device cmd connectivity airplane-mode disable
      fi ;;
    files) # what the pickers offer: a picture in the gallery, a file under Downloads
      local shared
      shared=$(mktemp -d)
      cp "$INSPECT/../app/screenshots/trash-light.png" "$shared/hall.png"
      echo "Primer first, two coats." > "$shared/paint.txt"
      echo "The quittenbrot recipe." > "$shared/recipe.txt"
      python3 -I "$INSPECT/pdf.py" "$shared/letter.pdf" "Bring the zwetschgenmus on Monday." &&
      adb push "$shared/recipe.txt" /sdcard/Download/recipe.txt > /dev/null &&
      adb push "$shared/letter.pdf" /sdcard/Download/letter.pdf > /dev/null &&
      adb push "$shared/hall.png" /sdcard/Pictures/hall.png > /dev/null &&
        adb push "$shared/paint.txt" /sdcard/Download/paint.txt > /dev/null &&
        device content call --uri content://media --method scan_volume --arg external_primary > /dev/null
      ;;
  esac
}

finish() {
  local code=$?
  [ -z "$recording" ] || record stop || true
  adb logcat -d -b main,system,crash > "$OUT/logcat.txt" 2> /dev/null || true
  if [ "$code" -ne 0 ]; then
    shot zz-last 2> /dev/null || true
    echo "the app's warnings:"
    grep -E " [WE] Ensydo[A-Za-z]* *:" "$OUT/logcat.txt" | tail -40 || true
  fi
  if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then
    echo "the app crashed:"
    grep -A 30 "FATAL EXCEPTION" "$OUT/logcat.txt" | head -60
    code=1
  fi
  rm -f "$OUT/ui.xml" "$OUT"/cpu-*.txt
  adb emu kill > /dev/null 2>&1 || true
  exit "$code"
}
trap finish EXIT

# The data goes in while the emulator boots.
new_account
seed > "$OUT/seed.log" 2>&1 &
seeding=$!
boot_emulator
# Once, before anything runs over adb: it restarts adb's side of the device, which would end a recording.
as_root
# Animations at their real length (smoke.sh turns them off), gesture navigation, and the on-screen
# keyboard although the emulator has a hardware one.
for scale in window_animation_scale transition_animation_scale animator_duration_scale; do
  device settings put global "$scale" 1
done
device cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural
device settings put secure show_ime_with_hard_keyboard 1
install_app "$APK"
set_theme "$theme"
set_font "$font"
[ "$language" = en ] || set_language "$language"
measure
dpi=$(device wm density | tail -1 | grep -oE '[0-9]+')
wait "$seeding" || { echo "the seed failed:" >&2; tail -20 "$OUT/seed.log" >&2; exit 1; }
open_app
sign_in "" "Seeded"
echo "signed in after $SECONDS s; ${width}x$height at $dpi dpi, $theme, font $font, $language"

mapfile -t lines < "$steps"
ended=
for n in "${!lines[@]}" end; do
  [ "$n" != end ] || { ended=1; break; }
  line=${lines[n]}
  python3 "$INSPECT/words.py" "$steps" $((n + 1)) > "$OUT/words"
  mapfile -d '' -t words < "$OUT/words"
  [ "${#words[@]}" -gt 0 ] || continue
  started=$(date +%s%N)
  # Not in an `if`: errors inside are each step's own `&&` and `return`.
  if step "${words[@]}" < /dev/null > "$OUT/step.log" 2>&1; then ok=ok; else ok=FAILED; fi
  printf '%-6s %6d ms  %s\n' "$ok" $((($(date +%s%N) - started) / 1000000)) "$line" | tee -a "$OUT/log.txt"
  sed 's/^/                   /' "$OUT/step.log" | tee -a "$OUT/log.txt"
  if [ "$ok" = FAILED ]; then
    failed=$((failed + 1))
    shot "failed-$failed"
    # What follows a missed step is seldom worth its wait.
    [ "$failed" -lt 3 ] || { echo "three steps failed, stopping" | tee -a "$OUT/log.txt"; ended=1; break; }
  fi
done
rm -f "$OUT/step.log" "$OUT/words"
if [ -f "$OUT/starts.txt" ]; then
  mapfile -t names < <(cut -d' ' -f1 "$OUT/starts.txt" | awk '!seen[$0]++')
  python3 "$INSPECT/start-table.py" "$OUT/starts.txt" "${names[@]}" | tee "$OUT/start.md"
fi
# bash leaves a loop on some errors and goes on after it: steps nobody ran mustn't look like a green run.
[ -n "$ended" ] || { echo "stopped at step $((n + 1)): ${lines[n]}" >&2; exit 1; }
[ "$failed" -eq 0 ] || { echo "$failed steps failed" >&2; exit 1; }
echo "inspect: done, $shots screenshots"
