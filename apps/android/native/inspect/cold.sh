# shellcheck shell=bash
# One cold start and its times: start.sh and inspect.sh's `starts` source this.
# Needs lib.sh's `device` and `PKG`, and OUT.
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
  device am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n "$PKG/.MainActivity" > "$OUT/am-start.txt"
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
    as_root || true
    device debuggerd -j "$pid" > "$OUT/hung-java.txt" 2>&1 || true
    device debuggerd -b "$pid" > "$OUT/hung-native.txt" 2>&1 || true
    return 1
  fi
  # What goes on after the list isn't cut off: the next start would pay for it.
  sleep 2
}
