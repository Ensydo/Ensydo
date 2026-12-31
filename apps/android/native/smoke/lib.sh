# shellcheck shell=bash
# What the native app's emulator runs share, sourced by smoke.sh (the gate) and by
# ../inspect/inspect.sh (screenshots and video on demand): the CLI as the account's second device,
# booting the emulator, the APK, finding and tapping what's on screen, signing in.
# The caller sets `set -euo pipefail`, OUT (where screenshots and dumps go) and the env
# smoke.sh's head lists (SMOKE_CLI, SMOKE_HOST_SERVER, SMOKE_APP_SERVER).

# ${#var} counts characters (a password field's dots) only in a UTF-8 locale.
export LC_ALL=C.UTF-8
SMOKE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
read -ra cli <<< "${SMOKE_CLI:?set SMOKE_CLI}"
host_server=${SMOKE_HOST_SERVER:?set SMOKE_HOST_SERVER}
app_server=${SMOKE_APP_SERVER:?set SMOKE_APP_SERVER}
SDK=${ANDROID_HOME:-$ANDROID_SDK_ROOT}
IMAGE=${SMOKE_IMAGE:-"system-images;android-35;google_apis;x86_64"}
GPU=${SMOKE_GPU:-swiftshader_indirect}
# The ID it's built with (gradle.properties); another for an APK built with -PensydoAppId.
PKG=${SMOKE_APP_ID:-$(sed -n 's/^ensydoAppId=//p' "$SMOKE/../gradle.properties")}
export PATH="$SDK/cmdline-tools/latest/bin:$SDK/platform-tools:$SDK/emulator:$PATH"

# The emulator's connection to adb drops now and then and is back within a second (its logcat: "adbd:
# connection terminated: write failed"). What's asked in between ends with "device offline" or "no
# devices/emulators found" before it reached the device, so it's safe to ask again, taps too: twice,
# once the device is back.
# When it drops while the device answers, adb ends without a word and half the answer. What changes
# nothing, or the same however often it's asked (`asks_only`), is asked again. The device ends such an
# answer with its exit code, so half a one is told from a "no". A tap, a key or a swipe may have gone
# through by then: the device notes each (`on_device_once`), so asked again it does it only if it
# hadn't begun. Anything else isn't repeated.
adb() {
  local try code err out='' ask='' why='' mark
  if asks_only "$@"; then
    out=$(mktemp)
    [ "$1" != shell ] || ask="${*:2}"
  elif [[ "$*" == "shell input "* ]]; then
    out=$(mktemp)
    ask=$(on_device_once "/data/local/tmp/smoke-once-$$-${out##*.}" "${*:2}")
  fi
  err=$(mktemp)
  for try in 1 2 3; do
    code=0
    if [ -n "$ask" ]; then
      # shellcheck disable=SC2016 # the device's $?
      command adb shell "$ask"'; printf "smoke-exit:%s" $?' > "$out" 2> "$err" || code=$?
      mark=$(tail -c 16 "$out" | tr -d '\0' | sed -n 's/.*\(smoke-exit:[0-9][0-9]*\)$/\1/p')
      if [ -n "$mark" ]; then
        truncate -s "-${#mark}" "$out"
        code=${mark#*:} why=
        break
      fi
      [ "$code" != 0 ] || code=255
    elif [ -n "$out" ]; then
      command adb "$@" > "$out" 2> "$err" || code=$?
    else
      command adb "$@" 2> "$err" || code=$?
    fi
    { [ "$code" -ne 0 ] && [ "$try" -lt 3 ]; } || break
    if grep -qE "^(adb|error): (device offline|no devices/emulators found|device .+ not found)" "$err"; then
      why="the device was offline for a moment"
    elif [ -n "$out" ]; then
      why="the answer was cut off"
    else
      break
    fi
    echo "adb: $why, asking again (adb $1)" >&2
    # Not back within a minute: the emulator is gone, not its connection.
    timeout 60 adb wait-for-device || break
    tunnel_again || true
    tunnel_lost
  done
  cat "$err" >&2
  rm -f "$err"
  # Else a run ends here without a word. (Three words: what's typed isn't said.)
  [ -z "$why" ] || [ "$code" = 0 ] || echo "adb: $why, giving up (adb ${*:1:3})" >&2
  if [ -n "$out" ]; then
    # Its reader may have seen enough (grep -q) and be gone.
    cat "$out" 2> /dev/null || true
    rm -f "$out"
  fi
  return "$code"
}
# $2 for the device's shell, run at most once however often it's asked: whoever makes the directory $1
# runs it and leaves its exit code there; asked again, it only tells that, once the first is through.
# The device hangs up on the shell of a lost connection: that one finishes what it began all the same.
on_device_once() {
  cat << EOF
trap "" HUP; n=$1; if mkdir \$n 2> /dev/null; then echo \$\$ > \$n/pid; ($2); echo \$? > \$n/code; fi; while [ ! -s \$n/code ] && kill -0 \$(cat \$n/pid) 2> /dev/null; do sleep 0.1; done; c=\$(cat \$n/code); (exit \${c:-1})
EOF
}
# Whether this adb call may be repeated after half an answer: it only asks, or does the same again.
asks_only() {
  case "$*" in
    "shell dumpsys "* | "shell set -o pipefail; dumpsys "* | "shell ps "* | "shell pidof "* | "shell cat "* | "shell id "* | "shell getprop "*) ;;
    "shell wm size" | "shell date +%s" | "shell [ -d "* | "shell for t in /proc/"*) ;;
    "shell rm -f /sdcard/ui.xml" | "shell uiautomator dump "*) ;;
    "exec-out screencap"* | "logcat -d "*) ;;
    *) return 1 ;;
  esac
}

device() { adb shell "$@" < /dev/null; }
# The emulator's Android, as its API level.
api() { device getprop ro.build.version.sdk | tr -d '\r'; }

new_account() {
  # The second device: the CLI, in a home of its own.
  export XDG_CONFIG_HOME="$OUT/cli-home"
  mkdir -p "$XDG_CONFIG_HOME"
  email="smoke-$(date +%s)-$RANDOM@example.test"
  # Letters and digits only: adb's `input text` mangles the rest.
  password="Smoke$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
  export ENSYDO_PASSWORD=$password
  "${cli[@]}" signup "$host_server" "$email" < /dev/null
}

# The emulator and its system image: a download of over 1 GB that sometimes breaks off ("Premature
# EOF"), so it gets three tries with a pause (SMOKE_SDK_PAUSE seconds, times the try) between them.
# One at a time: install-ahead.sh may have started it already, then this waits for it and finds it there.
install_emulator() {
  local try log="$OUT/sdkmanager.log" lock="${TMPDIR:-/tmp}/ensydo-emulator-install.lock"
  (
    ! command -v flock > /dev/null || flock 9
    for try in 1 2 3; do
      ! sdkmanager --install "$IMAGE" emulator platform-tools > "$log" 2>&1 < <(yes 2> /dev/null) || exit 0
      echo "sdkmanager failed (try $try of 3), its last lines:" >&2
      tr '\r' '\n' < "$log" | tail -20 >&2
      [ "$try" = 3 ] || sleep $((try * ${SMOKE_SDK_PAUSE:-15}))
    done
    exit 1
  ) 9> "$lock"
}

boot_emulator() {
  # avdmanager and the emulator look for AVDs in different default places on some images.
  export ANDROID_AVD_HOME="$HOME/.android/avd"
  mkdir -p "$ANDROID_AVD_HOME"
  install_emulator
  echo no | avdmanager create avd -n smoke -k "$IMAGE" -d "${SMOKE_DEVICE:-pixel_6}" --force > /dev/null
  # SMOKE_RAM: the phone's RAM in MB (meaning-measure.sh's 2 GB phone), else the AVD's own.
  nohup emulator -avd smoke -no-window -no-audio -no-boot-anim -no-snapshot -gpu "$GPU" \
    ${SMOKE_RAM:+-memory "$SMOKE_RAM"} > "$OUT/emulator.log" 2>&1 &
  booted=
  for _ in $(seq 1 150); do
    # Asked here every 2 s anyway, so not through adb() and its own tries.
    [ "$(command adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && booted=1 && break
    sleep 2
  done
  if [ -z "$booted" ]; then
    echo "the emulator didn't boot:" >&2
    tail -40 "$OUT/emulator.log" >&2
    exit 1
  fi
}

# adb as root (other apps' threads and /proc's times are its to read), if it isn't. Asked again: right
# after the boot adb may say "unable to connect for root: closed".
# adbd starts again for it, and adb's tunnel to the server, if the sign-in took it, goes with the old
# one: back it comes, or the app is offline from here on.
as_root() {
  for _ in 1 2 3 4 5; do
    [ "$(adb shell id -u 2> /dev/null | tr -d '\r')" != 0 ] || return 0
    adb root > /dev/null 2>&1 || true
    sleep 1
    timeout 60 adb wait-for-device || true
    tunnel_again || true
  done
  echo "adb doesn't get root" >&2
  return 1
}

# Sets adb's tunnel to the server again, if the app goes through it (tunnel_off: not while a run
# keeps the app offline on purpose).
tunnel_again() {
  [[ $app_server != http://127.0.0.1:* || -n ${tunnel_off:-} ]] ||
    command adb reverse "tcp:${app_server##*:}" "tcp:${host_server##*:}" > /dev/null
}
# The tunnel goes with adb's connection, also when that drops while nothing is asked: without it the
# app is offline for the rest of the run.
hold_tunnel() {
  local tunnels
  [[ $app_server == http://127.0.0.1:* && -z ${tunnel_off:-} ]] || return 0
  tunnels=$(command adb reverse --list 2> /dev/null) || return 0
  [[ $tunnels != *"tcp:${app_server##*:} "* ]] || return 0
  echo "adb's tunnel to the server was gone, setting it again" >&2
  tunnel_again || true
  tunnel_lost
}
# Counts a loss, when the app goes through the tunnel at all.
tunnel_lost() { [[ $app_server != http://127.0.0.1:* || -n ${tunnel_off:-} ]] || echo lost >> "$OUT/tunnel-lost"; }
# How often the app was without the tunnel so far: what it said meanwhile ("offline") was so.
tunnel_losses() { if [ -f "$OUT/tunnel-lost" ]; then wc -l < "$OUT/tunnel-lost"; else echo 0; fi; }

# No "isn't responding" or crash dialogs: on a slow emulator one of a preinstalled app ("Messages isn't
# responding") came up over the sign-in. They're off for our app too, so its hang or crash is read from
# the log at the end (app_died).
hide_dialogs() { device settings put global hide_error_dialogs 1; }
# Whether our app (or a process of its own, app:name) hung or crashed in native code (Rust), by the log
# in file $1; prints what Android said about it. A crash in Kotlin is smoke.sh's "FATAL EXCEPTION".
app_died() {
  local app="${PKG//./\\.}(:[^ ]+)?"
  grep -A 30 -E "ANR in $app( |\$)|>>> $app <<<" "$1"
}

# Installs the APK ($1).
install_app() {
  # The screen stays on: an app off screen stops polling, and smoke.sh's step 4 waits for a poll.
  adb shell svc power stayon true
  adb install -r "$1"
  # Reminders may show without the app asking first (its dialog would cover the screens the run taps).
  # Before Android 13 there's nothing to grant.
  [ "$(api)" -lt 33 ] || adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS
  # Android 8 can say "failed to clear the 'main' log" while others write to it: the older lines do no harm.
  adb logcat -c || true
  # The driver's trace (each effect's kind, each server call's path, status and time; never content).
  adb shell setprop log.tag.EnsydoDriver DEBUG
}

# Compiles what the APK's baseline profile names, and nothing learnt on this emulator.
compile() {
  device am force-stop "$PKG"
  [ "$(api)" -lt 34 ] || device pm art clear-app-profiles "$PKG" > /dev/null
  device am broadcast -f 0x20 -a androidx.profileinstaller.action.INSTALL_PROFILE \
    -n "$PKG/androidx.profileinstaller.ProfileInstallReceiver" | tee "$OUT/profile-install.txt"
  # The receiver answers 1 when the profile is there (2: it was already).
  grep -qE "result=[12]\b" "$OUT/profile-install.txt" || echo "::warning::the baseline profile wasn't installed"
  device am force-stop "$PKG"
  device cmd package compile -m speed-profile -f "$PKG"
  device dumpsys package dexopt | grep -A 6 -F "[$PKG]" || true
}

# exec-out has no exit code of its own: a picture without its end was cut off, and is taken again.
shot() {
  for _ in 1 2 3; do
    adb exec-out screencap -p > "$OUT/$1.png"
    ! tail -c 12 "$OUT/$1.png" | grep -qa IEND || break
  done
}
# Prints the screen's UI tree, or nothing when uiautomator can't read it yet ("null root node"
# while a window is still coming up): the callers retry, and `set -e` mustn't end the run on it.
# The last one goes first: uiautomator can fail and still exit 0, and an old screen isn't this one.
dump() {
  hold_tunnel
  adb shell rm -f /sdcard/ui.xml && adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1 && adb shell cat /sdcard/ui.xml || true
}
# The screen's UI tree into ui.xml, for a check that looks once: asked again (up to 10 times) while
# uiautomator can't read the screen, which says nothing about what's on it.
look() {
  for _ in $(seq 1 10); do
    dump > "$OUT/ui.xml"
    [ ! -s "$OUT/ui.xml" ] || return 0
    sleep 1
  done
  echo "uiautomator couldn't read the screen" >&2
  return 1
}
# Taps the centre of the first node whose text, content-desc or resource-id (testTag) matches.
tap() {
  local bounds
  for _ in $(seq 1 20); do
    dump > "$OUT/ui.xml"
    bounds=$(python3 "$SMOKE/uifind.py" "$OUT/ui.xml" "$1")
    if [ -n "$bounds" ]; then
      # shellcheck disable=SC2086 # "x y"
      adb shell input tap $bounds
      return 0
    fi
    sleep 1
  done
  echo "not found: $1" >&2
  dump > "$OUT/ui-missing.xml"
  return 1
}
# A quick swipe from $1,$2 to $3,$4, over content that takes taps. `input swipe` waits for the app after each
# event and leaves out the moves its time has run out for: an app busy with the touch gets the finger's lift at
# the far end with no move before it, which is a tap, as no real finger makes one. Here every move is sent, in
# one shell on the device so they come quickly.
swipe() {
  local i n=6 events="input motionevent DOWN $1 $2;"
  for i in $(seq 1 "$n"); do events+="input motionevent MOVE $(($1 + ($3 - $1) * i / n)) $(($2 + ($4 - $2) * i / n));"; done
  adb shell "$events input motionevent UP $3 $4"
}
# Waits until the screen shows this text (up to $2 seconds, default 60), measured by the clock:
# a dump can take seconds on the emulator. Stops early when signing in shows its error.
see() {
  local end=$((SECONDS + ${2:-60}))
  while [ "$SECONDS" -lt "$end" ]; do
    dump > "$OUT/ui.xml"
    grep -qF "$1" "$OUT/ui.xml" && return 0
    if grep -q 'resource-id="signin-error"' "$OUT/ui.xml"; then
      echo "the sign-in failed while waiting for: $1" >&2
      break
    fi
    sleep 1
  done
  echo "never saw: $1" >&2
  cp "$OUT/ui.xml" "$OUT/ui-missing.xml"
  return 1
}
# A few letters at a time: all keys of one `input text` have the time it began, and Android drops a key
# that's ten seconds old, which on a slow emulator is the end of a long text.
type_text() {
  local text=$1
  while [ -n "$text" ]; do
    adb shell input text "$(printf '%s' "${text:0:6}" | sed 's/ /%s/g')"
    text=${text:6}
  done
}
# Fills a text field (by testTag): taps it, waits until it has the focus (else the keys land in the
# field before it), empties it and types, then reads it back and types again when keys were lost.
# A secret field shows a dot for each character, so only its length is compared.
fill() {
  local tag=$1 want=$2 secret=${3:-} got focused last still
  for _ in $(seq 1 3); do
    tap "$tag"
    focused=
    for _ in $(seq 1 10); do
      dump > "$OUT/ui.xml"
      [ "$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" "$tag" focused)" = true ] && focused=1 && break
      sleep 1
    done
    # Without the focus the keys would land in the field before it: tap it again.
    if [ -z "$focused" ]; then
      echo "$tag: didn't take the focus, tapping it again" >&2
      continue
    fi
    # The keyboard can still be bound to the field before it for a moment after the focus moved.
    sleep 1
    adb shell input keyevent KEYCODE_MOVE_END
    got=$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" "$tag" text)
    # shellcheck disable=SC2046 # one keycode per word
    adb shell input keyevent $(printf 'KEYCODE_DEL %.0s' $(seq 1 $((${#got} + 2))))
    type_text "$want"
    # On an emulator that draws slowly the keys are still arriving: it's read until it's whole, or stopped growing.
    last= still=0
    for _ in $(seq 1 30); do
      dump > "$OUT/ui.xml"
      got=$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" "$tag" text)
      if [ -n "$secret" ]; then [ "${#got}" = "${#want}" ] && return 0; else [ "$got" = "$want" ] && return 0; fi
      if [ "$got" = "$last" ]; then still=$((still + 1)); else still=0; fi
      [ "$still" -ge 3 ] && break
      last=$got
      sleep 1
    done
    echo "$tag: the typed text didn't arrive whole, again" >&2
  done
  echo "$tag: couldn't type into it" >&2
  return 1
}
# Closes the on-screen keyboard, if it's up: uiautomator lists what lies under it too, and a tap there
# types a key. Back goes only to a keyboard that is up, never to the screen.
hide_keyboard() {
  local ime
  for _ in $(seq 1 10); do
    # Only the line that says it: at the whole dump, long and written in one go, the emulator's
    # connection dropped, three times running (red run 52913432035). A dump that
    # fails ends the run here: it says nothing about the keyboard.
    ime=$(adb shell "set -o pipefail; dumpsys input_method | { grep mInputShown= || true; }")
    [[ $ime == *mInputShown=true* ]] || break
    adb shell input keyevent KEYCODE_BACK
    sleep 2
  done
}
# Takes the emulator's hardware keyboard away (hw.keyboard=no in the AVD doesn't): Android drops a
# device whose file goes. Done once Android itself says there's none. `input keyevent` works without.
# Needs root.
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
# Whether the on-screen keyboard is up now. Asked as in hide_keyboard. It's called in conditions, where
# `set -e` doesn't count: a question that fails ends the run itself, or it would read as "not up".
keyboard_now() {
  local ime
  ime=$(adb shell "set -o pipefail; dumpsys input_method | { grep mInputShown= || true; }") || { echo "couldn't ask whether the keyboard is up" >&2; exit 1; }
  [[ $ime == *mInputShown=true* ]]
}
# Whether the on-screen keyboard comes up within $1 seconds (default 20).
keyboard_up() {
  local end=$((SECONDS + ${1:-20}))
  while [ "$SECONDS" -lt "$end" ]; do
    keyboard_now && return 0
    sleep 0.5
  done
  return 1
}
# The id of the task with this title, from the node tagged task-<id> that holds it.
task_id() {
  local id
  for _ in $(seq 1 10); do
    dump > "$OUT/ui.xml"
    id=$(task_id_in "$OUT/ui.xml" "$1")
    [ -n "$id" ] && { echo "$id"; return 0; }
    sleep 1
  done
  return 1
}
task_id_in() {
  python3 - "$1" "$2" <<'PY'
import re, sys
xml = open(sys.argv[1], encoding="utf-8").read()
# The row's tag comes first, its title somewhere inside it.
for m in re.finditer(r'resource-id="task-([0-9a-f-]+)"', xml):
    rest = xml[m.end():]
    nxt = rest.find('resource-id="task-')
    if 'text="%s"' % sys.argv[2] in (rest if nxt < 0 else rest[:nxt]):
        print(m.group(1))
        break
PY
}
# Retries a CLI listing until it shows the title (the CLI syncs on each call).
cli_sees() {
  local title=$1
  shift
  for _ in $(seq 1 30); do
    "${cli[@]}" ls "$@" 2>/dev/null | grep -qF "$title" && return 0
    sleep 2
  done
  echo "the CLI never saw: $title" >&2
  "${cli[@]}" ls "$@" >&2 || true
  return 1
}

# Opens the log-in page of a signed-out app: Log in on its start screen, unless the page is
# there already. Up to $1 seconds (default 60); returns 1 when it never came.
open_sign_in() {
  local end=$((SECONDS + ${1:-60})) tapped=-10 at
  while [ "$SECONDS" -lt "$end" ]; do
    dump > "$OUT/ui.xml"
    grep -q 'resource-id="signin-email"' "$OUT/ui.xml" && return 0
    # From this dump, not through tap: the page covers the button while it comes in, and tap would
    # wait for it in vain. Tapped again only when no page came for a while.
    at=$(python3 "$SMOKE/uifind.py" "$OUT/ui.xml" start-login)
    if [ -n "$at" ] && [ $((SECONDS - tapped)) -ge 10 ]; then
      # shellcheck disable=SC2086 # "x y"
      adb shell input tap $at
      tapped=$SECONDS
    fi
    sleep 1
  done
  echo "the log-in page never opened" >&2
  cp "$OUT/ui.xml" "$OUT/ui-missing.xml"
  return 1
}
# Is $app_server the server the log-in page names? (One that isn't Ensydo's own stands on it.) Reads the
# last dump. An address without encryption is shown with its http://, any other without its https://.
names_server() {
  grep -q 'resource-id="signin-server-line"' "$OUT/ui.xml" && grep -qF "text=\"${app_server#https://}\"" "$OUT/ui.xml"
}
# Chooses $app_server on the log-in page: its server line, or More ways to log in > Another server. The
# app asks the server before it takes it. The emulator's route to the host (10.0.2.2) can refuse the
# connection right after boot, or for the whole run (run 49955963352): from the second such try on it
# goes through adb's reverse tunnel instead (127.0.0.1 on the device is the server's port here).
use_server() {
  local try end
  hide_keyboard
  dump > "$OUT/ui.xml"
  ! names_server || return 0
  if grep -q 'resource-id="signin-server-line"' "$OUT/ui.xml"; then
    tap signin-server-line
  else
    tap signin-more
    tap signin-server-open
  fi
  for try in 1 2 3 4 5; do
    fill signin-server "$app_server"
    hide_keyboard
    tap signin-server-use
    end=$((SECONDS + 60))
    while [ "$SECONDS" -lt "$end" ]; do
      dump > "$OUT/ui.xml"
      ! names_server || return 0
      ! grep -q 'resource-id="signin-server-error"' "$OUT/ui.xml" || break
      sleep 1
    done
    echo "the app didn't reach $app_server (try $try)" >&2
    [ "$try" -lt 2 ] || tunnel_server
    sleep $((try * 3))
  done
  echo "the app never took the server" >&2
  cp "$OUT/ui.xml" "$OUT/ui-missing.xml"
  return 1
}
# From here on, for the rest of the run (l76lgnYB), the app reaches the server through adb's reverse tunnel.
tunnel_server() {
  local tunnel="http://127.0.0.1:${app_server##*:}"
  [ "$app_server" != "$tunnel" ] || return 0
  adb reverse "tcp:${app_server##*:}" "tcp:${host_server##*:}" > /dev/null
  echo "the emulator doesn't reach $app_server, signing in at $tunnel through adb's tunnel" >&2
  app_server=$tunnel
}
# Types a six-digit code: the last digit sends it, so there's nothing to read back.
fill_code() {
  local tag=$1
  tap "$tag"
  for _ in $(seq 1 10); do
    dump > "$OUT/ui.xml"
    [ "$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" "$tag" focused)" = true ] && break
    sleep 1
  done
  sleep 1
  type_text "$2"
}
# Signs the app in, from its start screen or its log-in page, and waits for the text $2 (a task
# of the account) to show. $1: the filled page's screenshot name, or empty for none.
sign_in() {
  # Keys meant for one field can still land in the one before it (run 49883993977), so read the
  # address back and fill again what's wrong.
  local filled try
  open_sign_in
  use_server
  filled=
  for _ in 1 2 3; do
    fill signin-email "$email"
    fill signin-password "$password" secret
    dump > "$OUT/ui.xml"
    [ "$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" signin-email text)" = "$email" ] && filled=1 && break
    echo "the sign-in fields changed after they were filled, filling them again" >&2
  done
  if [ -z "$filled" ]; then
    echo "the sign-in fields kept changing after they were filled" >&2
    exit 1
  fi
  [ -z "${1:-}" ] || shot "$1"
  tap signin-submit
  # Argon2id on the emulator's CPU, then the first sync. Right after boot the emulator's network
  # can still refuse the connection to the host ("unreachable", queue run 49711672863): the page
  # says so and stays, so try again as a person would, a few times, and say so in the log.
  # From the second such try on it goes through adb's tunnel (use_server).
  for try in 1 2 3 4 5; do
    see "$2" 180 && break
    # Only when this try failed as unreachable (the app's warning, not the page's wording).
    [ "$try" -lt 5 ] && [ "$(adb logcat -d -s Ensydo:W | grep -c 'sign-in failed: unreachable')" -ge "$try" ] || exit 1
    echo "the sign-in couldn't reach the server (try $try), signing in again" >&2
    if [ "$try" -ge 2 ]; then
      tunnel_server
      use_server
    fi
    sleep $((try * 3))
    tap signin-submit
  done
}

# The background sync's job (SyncWork, reminders.push-choice): its JobScheduler <namespace>:<id>s,
# none when it isn't set.
sync_jobs() { adb shell dumpsys jobscheduler "$PKG" | python3 "$SMOKE/jobs.py" "$PKG"; }
# Waits until the background sync's job is set ($1 = 1) or gone ($1 = 0), up to 30 s.
sync_job_is() {
  local jobs
  for _ in $(seq 1 15); do
    jobs=$(sync_jobs)
    { [ "$1" = 1 ] && [ -n "$jobs" ]; } || { [ "$1" = 0 ] && [ -z "$jobs" ]; } && return 0
    sleep 2
  done
  echo "the background sync's job: wanted $([ "$1" = 1 ] && echo set || echo gone), found: ${jobs:-none}" >&2
  adb shell dumpsys jobscheduler "$PKG" > "$OUT/jobscheduler.txt" 2>&1 || true
  return 1
}
# Whether the phone's clock is at $1 (seconds since 1970), give or take a minute.
clock_at() {
  local off=$(($(adb shell date +%s | tr -d '\r') - $1))
  [ "${off#-}" -le 60 ]
}
# Sets the phone's clock to $1 (seconds since 1970), as root, with the network's time off so it stays.
clock_to() {
  as_root
  tunnel_again
  adb shell settings put global auto_time 0
  adb shell date -u "$(date -u -d "@$1" +%m%d%H%M%Y.%S)" > /dev/null || true
  # Else through the alarm service (what Settings' own clock uses).
  clock_at "$1" || adb shell cmd alarm set-time "$(($1 * 1000))" > /dev/null || true
  clock_at "$1" || { echo "the phone's clock didn't move" >&2; return 1; }
}
# The last line of a periodic background sync's run that WorkManager let run to its end. One it
# stopped on the way ("…, stopped") isn't the job's: the app's process, started by the clock's change,
# takes `am kill` for a force-stop and sets its jobs again, also one that just began. WorkManager
# starts that one again by itself, and that run's line is the one to wait for.
sync_run_last() {
  adb logcat -d -s EnsydoSync:I | tr -d '\r' | grep "run periodic:" | grep -v ", stopped$" | tail -1 || true
}
# Runs the background sync's job now, as Android does once its 15 minutes are up, and prints how
# its run ended (SyncWork's line: Synced, Live, Skipped or Failed). WorkManager runs a periodic job
# only once its period is up by the wall clock, so the phone's clock moves on 16 minutes first.
sync_job_run() {
  local before last jobs id ns try
  before=$(sync_run_last)
  [ -n "$(sync_jobs)" ] || { echo "the background sync's job isn't set" >&2; return 1; }
  clock_to $(($(adb shell date +%s | tr -d '\r') + 960))
  for try in $(seq 0 59); do
    # Forced again every 20 s until it ran: the app's process, started by this very run (or by the
    # clock's change), takes `am kill` for a force-stop and sets its jobs again, which can drop the
    # forced run before it began. The job set instead waits for a network Android has checked, which
    # an emulator doesn't always have. Its ids are read each time, as they change with that.
    if [ $((try % 10)) = 0 ]; then
      jobs=$(sync_jobs)
      [ "$try" = 0 ] || echo "the background sync's job hasn't run yet, running it again" >&2
      [ -n "$jobs" ] || [ "$try" != 0 ] || { echo "the background sync's job went when the clock moved" >&2; return 1; }
      # Each is <namespace>:<id> (jobs.py); the namespace is empty before Android 14.
      for id in $jobs; do
        ns=${id%%:*}
        adb shell cmd jobscheduler run -f ${ns:+-n "$ns"} "$PKG" "${id#*:}" > /dev/null || true
      done
    fi
    last=$(sync_run_last)
    if [ -n "$last" ] && [ "$last" != "$before" ]; then
      echo "${last##*run periodic: }" | tr -d '\r'
      return 0
    fi
    sleep 2
  done
  echo "the background sync's job never ran to its end" >&2
  return 1
}
# Waits, up to 30 s, until the phone has a network again (after airplane mode).
network_back() {
  for _ in $(seq 1 15); do
    adb shell dumpsys connectivity | grep -q "Active default network: [0-9]" && return 0
    sleep 2
  done
  echo "the phone's network didn't come back in 30 s" >&2
}
# Leaves the app with Home and opens it again as the launcher does, just as it was.
leave_and_return() {
  local front
  adb shell input keyevent KEYCODE_HOME
  for _ in $(seq 1 40); do
    front=$(adb shell dumpsys activity activities | grep -m1 topResumedActivity || true)
    [[ $front == */* && $front != *"$PKG"* ]] && break
    sleep 0.5
  done
  [[ $front == */* && $front != *"$PKG"* ]] || { echo "Home didn't leave the app: $front" >&2; return 1; }
  # (The launcher is in front before Android is done putting the app away.)
  sleep 2
  adb shell am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n "$PKG/.MainActivity" > /dev/null
}
# Sends the app to the background and ends its process, as Android does to an app in the
# background (not a force-stop: that would take its alarms and jobs away, as no user does).
kill_app() {
  adb shell input keyevent KEYCODE_HOME
  sleep 2
  for _ in $(seq 1 10); do
    adb shell am kill --user 0 "$PKG" # (Android 8 finds no app without the user)
    [ -z "$(adb shell pidof "$PKG" 2> /dev/null | tr -d '\r' || true)" ] && return 0
    sleep 1
  done
  echo "the app's process didn't end" >&2
  return 1
}
# What the app holds in memory (PSS), its WebView's own processes too.
memory() {
  device dumpsys meminfo > "$OUT/meminfo.txt"
  python3 "$SMOKE/measure.py" all "$OUT/meminfo.txt" "$PKG"
}
