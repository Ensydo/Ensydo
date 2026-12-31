#!/usr/bin/env bash
# Looks at the real native app: boots the emulator, signs in to a seeded account and runs a list of
# steps (tap, type, a held finger, Back with its progress, recordings), leaving screenshots, UI
# trees and video in <out>. Animations run at their real length. How to use it: README.md here.
#   apps/android/native/inspect/inspect.sh <apk> <out dir>
# Env: smoke.sh's (SMOKE_CLI, SMOKE_HOST_SERVER, SMOKE_APP_SERVER), and
#   INSPECT_SCRIPT  a file of steps/ without its ending (default: tour), or
#   INSPECT_STEPS   the steps themselves, separated by new lines or " ;; "
#   INSPECT_TASKS   this many more tasks in the account (seed.sh)
#   INSPECT_ANDROID  the emulator's Android as its API level (35); before 29 there's no held finger, theme or language
#   INSPECT_THEME light|dark, INSPECT_FONT (1.0), INSPECT_LANGUAGE (en, de)
# A step is data: words.py splits it into words and checks each, and no shell ever runs it.
set -euo pipefail
INSPECT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
APK=$1
OUT=$2
mkdir -p "$OUT"
if [ -n "${INSPECT_ANDROID:-}" ]; then
  [[ $INSPECT_ANDROID =~ ^[2-9][0-9]$ ]] || { echo "not an API level: $INSPECT_ANDROID" >&2; exit 2; }
  export SMOKE_IMAGE="system-images;android-$INSPECT_ANDROID;google_apis;x86_64"
fi
# shellcheck source=../smoke/lib.sh
. "$INSPECT/../smoke/lib.sh"
# shellcheck source=seed.sh
. "$INSPECT/seed.sh"
# shellcheck source=cold.sh
. "$INSPECT/cold.sh"
# shellcheck source=talkback.sh
. "$INSPECT/talkback.sh"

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
aimed=      # and where `aim` last found something
down=       # set while the finger is down
edge=       # the side a held Back gesture came from
recording=  # the running recording's name
measuring=  # the name of the stretch `frames` measures
profiling=  # and of the one `profile` records
guest_cli=() # the guest's own CLI, after `guest released`
editing=    # the process of `guest busy`
model=      # and of `model on`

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
# The phone really turned, with what then sits at its sides: a camera hole and the three buttons. They
# stay when it's turned back: adding or taking them starts the activity again, which turning a phone
# doesn't. So a script that checks what survives a turn begins with `turn side`, `turn upright` (Android 11
# takes the buttons only at the second turn).
turn() {
  local hole=com.android.internal.display.cutout.emulation.hole
  local buttons=com.android.internal.systemui.navbar.threebutton
  device settings put system accelerometer_rotation 0
  device cmd overlay enable "$hole" && device cmd overlay enable-exclusive --category "$buttons" || return 1
  device settings put system user_rotation "$([ "$1" = side ] && echo 1 || echo 0)" || return 1
  sleep 2
  measure
  if [ "$1" = side ]; then local w=$width; width=$height height=$w; fi
}
open_app() { device am start -W -n "$PKG/.MainActivity" > /dev/null; }
# Home, and only on once Android has stopped the app, which is when it counts as left; prints the state
# Android gives it. While the leaving animation runs, the app is still on the screen.
leave_app() {
  local state end=$((SECONDS + 30))
  device input keyevent KEYCODE_HOME || return 1
  until state=$(device dumpsys activity activities | python3 "$INSPECT/stopped.py" "$PKG"); do
    [ "$SECONDS" -lt "$end" ] || { echo "not stopped 30 s after Home: $state"; return 1; }
    sleep 0.3
  done
  echo "$state"
}

# Sets px and py to where $1 points (at.py), waiting up to $2 (15) s for it to be on the screen.
locate() {
  local at end=$((SECONDS + ${2:-15}))
  if [ "$1" = aimed ]; then
    [ -n "$aimed" ] || { echo "nothing was aimed at"; return 1; }
    read -r px py <<< "$aimed"
    return
  fi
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
# Scrolls down until $1 is on the screen, off its bottom edge and the bar there. Fails at the end.
reach() {
  local near=
  for _ in $(seq 1 20); do
    if locate "$1" 0 > /dev/null; then
      # Low down it may be under the bar: once more, unless that's where the page ends.
      [ "$py" -gt $((height * 80 / 100)) ] && [ -z "$near" ] || return 0
      near=1
    fi
    device input swipe $((width / 2)) $((height * 70 / 100)) $((width / 2)) $((height * 45 / 100)) 300
    sleep 0.8
  done
  echo "not reached by scrolling: $1"
  return 1
}
# Back until $1 is on the screen, and says how often: not once when it's there already.
back_to() {
  local n
  for n in 0 1 2 3; do
    if locate "$1" 3 > /dev/null; then echo "Back: $n"; return 0; fi
    [ "$n" = 3 ] || device input keyevent KEYCODE_BACK || return 1
  done
  echo "Back 3 times, and still not on the screen: $1"
  return 1
}
# Fails when $1 is on the screen, or when the screen can't be read, which would say nothing.
hidden() {
  local at
  for _ in $(seq 1 10); do
    dump > "$OUT/ui.xml"
    [ ! -s "$OUT/ui.xml" ] || break
    sleep 1
  done
  [ -s "$OUT/ui.xml" ] || { echo "the screen couldn't be read"; return 1; }
  at=$(python3 "$INSPECT/at.py" "$OUT/ui.xml" "$width" "$height" "$x" "$y" "$1") || return 1
  [ -z "$at" ] || { echo "on the screen: $1"; return 1; }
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

# Two fingers above and below $1, from $2 to $3 percent of the height apart, over $4 ms.
pinch() {
  local a=$((height * $2 / 200)) b=$((height * $3 / 200))
  locate "$1" && fingers "$4" "$px,$((py - a)):$px,$((py - b))" "$px,$((py + a)):$px,$((py + b))"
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

# What the app gives the phone outside its window (quick add's card, tile and shortcuts): each
# started as the launcher, another app or the panel starts it.
outside() {
  local card="$PKG/com.ensydo.app.QuickAddActivity" main="$PKG/com.ensydo.nativeapp.MainActivity" tile="$PKG/com.ensydo.app.QuickAddTile"
  case $1 in
    new) device am start -W -a com.ensydo.app.NEW_TASK -n "$card" ;;
    speak) device am start -W -a com.ensydo.app.SPEAK -n "$card" ;;
    inbox) device am start -W -a android.intent.action.VIEW -n "$main" --es com.ensydo.app.ADD_TASK inbox ;;
    today) device am start -W -a android.intent.action.VIEW -n "$main" --es com.ensydo.app.OPEN_VIEW today ;;
    text) device am start -W -a android.intent.action.PROCESS_TEXT -t text/plain -n "$card" --es android.intent.extra.PROCESS_TEXT "'Return the library books'" ;;
    share) device am start -W -a android.intent.action.SEND -t text/plain -n "$card" --es android.intent.extra.SUBJECT "'A page'" --es android.intent.extra.TEXT https://example.com/page ;;
    panel) device cmd statusbar add-tile "$tile" && sleep 1 && device cmd statusbar expand-settings && sleep 2 ;;
    tile) device cmd statusbar click-tile "$tile" ;;
    # Its process gone, as Android ends one that's in the background (a force stop greys its widgets).
    killed) device am kill "$PKG" && sleep 1 && ! device pidof "$PKG" ;;
    # As after a night's restart: the lock screen away, the app not started by anyone.
    reboot)
      adb reboot && adb wait-for-device || return 1
      local n
      for n in $(seq 1 90); do
        [ "$(adb shell getprop sys.boot_completed 2> /dev/null | tr -d '\r')" != 1 ] || break
        sleep 2
      done
      sleep 20
      device input keyevent KEYCODE_WAKEUP && device wm dismiss-keyguard && device input keyevent KEYCODE_HOME && sleep 5 ;;
    widgets) device dumpsys appwidget > "$OUT/widgets.txt" ;;
    shortcuts) device dumpsys shortcut > "$OUT/shortcuts.txt" ;;
    lock) device locksettings set-pin 1234 && device input keyevent KEYCODE_SLEEP && sleep 2 && device input keyevent KEYCODE_WAKEUP && sleep 1 ;;
    unlock)
      device input keyevent KEYCODE_WAKEUP
      device wm dismiss-keyguard && sleep 1 && device input text 1234 && device input keyevent KEYCODE_ENTER && sleep 1 &&
        device locksettings clear --old 1234 ;;
    # The phone has the PIN 1234, or none, without being locked now.
    pin) device locksettings set-pin 1234 ;;
    no-pin) device locksettings clear --old 1234 ;;
    # Android's own page to add a fingerprint; then the emulator's sensor is touched, by a finger it knows or not.
    enroll) device am start -W -a android.settings.FINGERPRINT_ENROLL ;;
    finger) adb emu finger touch 1 && sleep 1 && adb emu finger remove ;;
    wrong-finger) adb emu finger touch 9 && sleep 1 && adb emu finger remove ;;
    # The notifications as Android has them, with their words, into notices.txt.
    notices) device dumpsys notification --noredact > "$OUT/notices.txt" ;;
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

# The address `me:` (the account's) or `guest:` stands for; any other word as it is.
address() {
  case $1 in
    me:) echo "$email" ;;
    guest:) cat "$OUT/cli-home/guest.txt" ;;
    *) printf '%s\n' "$1" ;;
  esac
}
# The guest's account, made with their CLI (in a subshell: as_guest).
new_guest() {
  local guest
  guest="guest-$(date +%s)-$RANDOM@example.test"
  mkdir -p "$XDG_CONFIG_HOME" && echo "$guest" > "$OUT/cli-home/guest.txt" &&
    ENSYDO_PASSWORD="Guest$RANDOM$RANDOM$RANDOM" "${cli[@]}" signup "$host_server" "$guest" < /dev/null
}
# The CLI with these words; task:<title> stands for that task's id, soon:<n> for the time in n minutes,
# me: and guest: for their addresses, invite: for the newest invitation, file: for a small file.
on_cli() {
  local words=() word
  for word in "$@"; do
    if [[ $word == task:* ]]; then
      word=$("${cli[@]}" ls --json | python3 "$INSPECT/task-id.py" "${word#task:}") || return 1
    elif [[ $word == soon:* ]]; then
      word=$(date -d "+${word#soon:} minutes" '+%Y-%m-%d %H:%M') || return 1
    elif [[ $word == invite: ]]; then
      word=$("${cli[@]}" invites | awk '/^[^ ]/ { id = $1 } END { print id }') || return 1
    elif [[ $word == file: ]]; then
      word="$OUT/cli-home/keys.txt"
      echo "Two keys, the small one is for the boat." > "$word"
    else
      word=$(address "$word") || return 1
    fi
    words+=("$word")
  done
  "${cli[@]}" "${words[@]}"
}

# The account of the store's pictures (apps/cli/dev/demo.ts), in language $1: made, and the app signed in
# to it on the demo's day, Tuesday 10 Nov 2026, 9:41 in Berlin, with a tidy status bar.
demo_account() {
  local shows
  export XDG_CONFIG_HOME="$OUT/cli-home/demo-$1"
  mkdir -p "$XDG_CONFIG_HOME"
  email="demo-$1-$(date +%s)-$RANDOM@example.test"
  shows=$("${cli[@]/ensydo.mjs/demo.mjs}" "$host_server" "$email" "$1" "$XDG_CONFIG_HOME/ensydo" < /dev/null | tail -1) || return 1
  set_language "$1" && device cmd alarm set-timezone Europe/Berlin > /dev/null &&
    clock_to "$(date -d 2026-11-10T09:41:00+01:00 +%s)" && status_bar || return 1
  open_app && sign_in "" "$shows"
}
# The phone's status bar as in an advert, by its own demo mode: 9:41, full battery and signal, nothing else.
status_bar() {
  local part
  device settings put global sysui_demo_allowed 1 || return 1
  for part in "enter" "clock -e hhmm 0941" "battery -e level 100 -e plugged false -e powersave false" \
    "network -e wifi show -e level 4 -e fully true" "network -e mobile hide" "notifications -e visible false"; do
    device "am broadcast -a com.android.systemui.demo -e command $part" > /dev/null || return 1
  done
}

# Takes the emulator's hardware keyboard away (hw.keyboard=no in the AVD doesn't): Android drops a
# device whose file goes. Done once Android itself says there's none. `input keyevent` works without.
no_keys() {
  # shellcheck disable=SC2016 # the device's shell expands it
  device 'for d in /dev/input/event*; do getevent -pl $d | grep -qw KEY_Q && echo "gone: $d" && rm $d; done; true'
  for _ in $(seq 1 20); do
    device am get-config > "$OUT/config.txt"
    ! grep -e -nokeys "$OUT/config.txt" || return 0
    sleep 0.5
  done
  cat "$OUT/config.txt"
  device getevent -pl
  return 1
}

# Runs one step, its words checked by words.py.
step() {
  local verb=$1
  shift
  case $verb in
    tap) # several in one shell on the device, so they come quickly
      locate "$1" && device "$(for _ in $(seq "${2:-1}"); do printf 'input tap %s %s;' "$px" "$py"; done)" ;;
    aim) # found now, so that `tap +0%,+0%` reads no tree while `frames` measures
      locate "$1" && x=$px y=$py aimed="$px $py" ;;
    reach) reach "$1" ;;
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
    back) if [ -n "${1:-}" ]; then back_to "$1"; else device input keyevent KEYCODE_BACK; fi ;;
    hidden) hidden "$1" ;;
    key) case $1 in *+*) device input keycombination $(printf 'KEYCODE_%s ' ${1//+/ }) ;; *) device input keyevent "KEYCODE_$1" ;; esac ;;
    # adb's `input text` takes plain characters only; titles with others come from `other add`.
    type) device "input text '$(address "$1" | sed 's/ /%s/g')'" ;;
    # (A password shows dots: `fill` then compares only how many.)
    fill) dump > "$OUT/ui.xml"; fill "$1" "$(address "$2")" "$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" "$1" password | grep -x true)" ;;
    see) locate "~$1" "${2:-30}" ;;
    wait) sleep "$(seconds "$1")" ;;
    shot) look "$1" ;;
    record) record "$@" ;;
    frames) frames "$@" ;;
    profile) profile "$@" ;;
    starts) starts "$@" ;;
    seed) if [ "$1" = heavy ]; then heavy; else bulk "$1" "${2:-40}"; fi ;;
    memory) memory | sed "s/^/$1: /" | tee -a "$OUT/memory.txt" ;;
    theme) set_theme "$1" ;;
    font) set_font "$1" ;;
    language) set_language "$1" ;;
    screen) set_screen "$1" ;;
    turn) turn "$1" ;;
    keys) no_keys ;;
    app)
      case $1 in
        start) open_app ;;
        stop) device am force-stop "$PKG" ;; # the next start is cold
        kill) kill_app ;; # as Android does to an app in the background: it comes back where it was
        compile) # its baseline profile, as a phone has it after a night (or from Google Play)
          compile && open_app ;;
        home) device input keyevent KEYCODE_HOME ;;
        leave) leave_app ;;
      esac ;;
    account)
      case $1 in
        invited) # another person shares a list with the account
          (
            as_guest
            new_guest &&
              "${cli[@]}" list add "Summer at the lake" &&
              "${cli[@]}" add "Book the cabin" --list "Summer at the lake" &&
              "${cli[@]}" share "Summer at the lake" "$email"
          ) ;;
        guest) (as_guest && new_guest) ;; # another person, with nothing shared yet
        new) # signed out (tap logout): an account with nothing in it, and the app signed in to it
          export XDG_CONFIG_HOME="$OUT/cli-home/new"
          mkdir -p "$XDG_CONFIG_HOME"
          email="new-$(date +%s)-$RANDOM@example.test"
          "${cli[@]}" signup "$host_server" "$email" < /dev/null && sign_in "" Inbox ;;
        demo) demo_account "$2" ;; # signed out too
      esac ;;
    other) on_cli "$@" ;; # the account's other device
    guest) # the person who shared a list (`account invited`, `seed heavy`)
      case $1 in
        busy) guest_edits > "$OUT/guest-edits.log" 2>&1 & editing=$! ;;
        idle) [ -z "$editing" ] || { kill "$editing"; wait "$editing" 2> /dev/null || true; editing=; } ;;
        released) # from here on, the CLI of the newest release that syncs with this server
          [ -f "${SMOKE_RELEASED_CLI:-}" ] && guest_cli=(node "$SMOKE_RELEASED_CLI") ;;
        *) (as_guest && on_cli "$@") ;;
      esac ;;
    outside) outside "$1" ;;
    model) # a model for Ask, on the runner (the phone's http://10.0.2.2:8099/v1)
      echo "$1" > "$OUT/model.txt"
      [ -n "$model" ] || { python3 "$INSPECT/model.py" 8099 "$OUT/model.txt" > "$OUT/model.log" 2>&1 & model=$!; } ;;
    offline) # no network at all, and back; airplane mode leaves adb's tunnel (sign_in), so that goes too
      if [ "$1" = on ]; then
        tunnel_off=1 # (lib.sh would set it again)
        device cmd connectivity airplane-mode enable && adb reverse --remove-all
      else
        tunnel_off=
        device cmd connectivity airplane-mode disable || return 1
        [ -z "${app_server##http://127.0.0.1:*}" ] || return 0
        adb reverse "tcp:${app_server##*:}" "tcp:${host_server##*:}" > /dev/null
      fi ;;
    files) # what the pickers offer: a picture in the gallery, a file and a drawing under Downloads
      local shared
      shared=$(mktemp -d)
      cp "$INSPECT/../app/screenshots/trash-light.png" "$shared/hall.png"
      echo "Primer first, two coats." > "$shared/paint.txt"
      echo '{"type":"excalidraw","version":2,"source":"","elements":[],"appState":{},"files":{}}' > "$shared/plan.excalidraw"
      adb push "$shared/hall.png" /sdcard/Pictures/hall.png > /dev/null &&
        adb push "$shared/paint.txt" /sdcard/Download/paint.txt > /dev/null &&
        adb push "$shared/plan.excalidraw" /sdcard/Download/plan.excalidraw > /dev/null &&
        device content call --uri content://media --method scan_volume --arg external_primary > /dev/null
      ;;
  esac
}

finish() {
  local code=$?
  [ -z "$recording" ] || record stop || true
  [ -z "$editing" ] || kill "$editing" 2> /dev/null || true
  [ -z "$model" ] || kill "$model" 2> /dev/null || true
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
# Before Android 10 there is only the bar with its three buttons.
[ "$(api)" -lt 29 ] || device cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural
device settings put secure show_ime_with_hard_keyboard 1
install_app "$APK"
[ "$(api)" -lt 29 ] || set_theme "$theme"
set_font "$font"
[ "$language" = en ] || set_language "$language"
measure
device am get-config > "$OUT/config.txt" || true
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
