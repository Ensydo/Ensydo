# The move's screens as somebody meets them who reads German with the largest letters, or listens to TalkBack
# (sourced by move.sh). `look` is set for a case named "look:…"; without it nothing here does anything.
# shellcheck shell=bash
look=

locate() { local at; at=$(at "$1" "${2:-20}") || return 1; read -r px py <<< "$at"; }

# Before the app's first start (an update keeps both, cleared data only the font size).
dressed() {
  [ -n "$look" ] || return 0
  device cmd locale set-app-locales "$PKG" --locales de
  device settings put system font_scale 2.0
  # The recovery key's sheets keep themselves out of screenshots; a test image lets them in.
  device settings put secure disable_secure_windows 1
  louder
}
undressed() {
  # (The case ran in a shell of its own: whether TalkBack is on is not known here.)
  talkback off
  device settings put system font_scale 1.0
  device settings put secure disable_secure_windows 0
}
# TalkBack writes what it says into the log, and over the screen: its own developer settings.
louder() {
  local dir=/data/user_de/0/$TALKBACK owner
  device pm path "$TALKBACK" > /dev/null || { echo "this emulator has no TalkBack" >&2; return 1; }
  owner=$(device stat -c %U "$dir" | tr -d '\r')
  device "am force-stop $TALKBACK; mkdir -p $dir/shared_prefs; echo '<?xml version=\"1.0\" encoding=\"utf-8\"?><map><string name=\"pref_log_level\">2</string><boolean name=\"pref_tts_overlay\" value=\"true\" /></map>' > $dir/shared_prefs/${TALKBACK}_preferences.xml; chown -R $owner:$owner $dir/shared_prefs; restorecon -R $dir/shared_prefs"
}
# What TalkBack's process has logged, as speech-<name>.txt.
said() { device logcat -d --pid="$(device pidof "$TALKBACK" | tr -d '\r')" > "$OUT/speech-$1.txt" || true; }
# The screen as it is, then with TalkBack: what it says as it comes, and at each of $2 flicks to the right.
heard() {
  [ -n "$look" ] || return 0
  local i
  shot "look-$1"
  dump > "$OUT/look-$1.xml"
  talkback on
  shot "look-$1-0"
  for i in $(seq 1 "$2"); do
    talkback next
    sleep 1.5
    shot "look-$1-$i"
  done
  said "$1"
  talkback off
}

# With the largest letters a button may be further down: a finger looks for it, down and up again.
eval "plain_$(declare -f tap)"
tap() {
  local try from to spot
  if [ -n "$look" ]; then
    for try in $(seq 1 24); do
      dump > "$OUT/ui.xml"
      spot=$(python3 "$SMOKE/uifind.py" "$OUT/ui.xml" "$1")
      # Not where the tab bar lies over the page: the touch would be the bar's.
      case $1 in
        nav-*) ;;
        *) ! grep -q 'resource-id="nav-browse"' "$OUT/ui.xml" || [ "${spot##* }" -lt $((height * 84 / 100)) ] 2> /dev/null || spot= ;;
      esac
      # Nor a button of which only the edge shows, at the very bottom: that touch is the system's.
      [ -z "$spot" ] || [ "${spot##* }" -lt $((height * 95 / 100)) ] || spot=
      [ -z "$spot" ] || break
      if [ "$try" -lt 4 ]; then sleep 1; continue; fi
      from=65 to=40
      [ "$try" -lt 14 ] || { from=40; to=65; }
      device input swipe $((width / 2)) $((height * from / 100)) $((width / 2)) $((height * to / 100)) 300
      sleep 1
    done
  fi
  plain_tap "$1"
}
