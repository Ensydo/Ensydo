# TalkBack itself, by its own gestures (sourced by inspect.sh and move/move.sh, which bring `device`, SDK, OUT and
# `locate`: sets px and py to where something is). Needs root (fingers.py) and `measure` first.
# shellcheck shell=bash
TALKBACK=com.google.android.marvin.talkback
talking=    # set while TalkBack is on
access_ready= # set once Access.java is built and on the emulator
INSPECT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

# What places in per cent count from.
measure() {
  local size
  size=$(device wm size | tail -1 | grep -oE '[0-9]+x[0-9]+')
  width=${size%x*} height=${size#*x}
}
# Fingers on the touch screen itself (fingers.py): $1 ms, then a path for each.
fingers() { python3 "$INSPECT/fingers.py" "$width" "$height" "$@"; }
# Builds $1.java and puts it on the emulator as /data/local/tmp/<its name, small>.dex, for app_process.
on_device() {
  local tools android into="$OUT/$1-built"
  tools=$(printf '%s\n' "$SDK"/build-tools/* | sort -V | tail -1)
  android=$(printf '%s\n' "$SDK"/platforms/android-*/android.jar | sort -V | tail -1)
  mkdir -p "$into" &&
    javac --release 17 -cp "$android" -d "$into" "$INSPECT/$1.java" &&
    "$tools/d8" --min-api 26 --lib "$android" --output "$into" "$into"/*.class &&
    adb push "$into/classes.dex" "/data/local/tmp/${1,,}.dex" > /dev/null || return 1
  rm -r "$into"
}
# TalkBack's actions of the app's nodes, read and run as TalkBack does (Access.java).
access() {
  [ -n "$access_ready" ] || { on_device Access && access_ready=1; } || return 1
  local words=() word
  for word in "$@"; do words+=("'${word//\'/\'\\\'\'}'"); done
  device "CLASSPATH=/data/local/tmp/access.dex:/system/framework/uiautomator.jar app_process /system/bin Access ${words[*]}"
}
# `uiautomator` switches it off while it reads the tree: read no tree while it's on.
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
    find) # a finger there: its frame has to be around it (a tap can get lost: six tries, a slow emulator loses several in a row)
      locate "$2" || return 1
      local try
      for try in 1 2 3 4 5 6; do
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
