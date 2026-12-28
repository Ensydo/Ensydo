#!/usr/bin/env bash
# A random user on the real native app, and the app killed at any moment (README.md here): boots the emulator, signs
# the app in to a small account, runs both and leaves what they saw in <out>.
#   apps/android/native/monkey/run.sh <apk> <out dir>
# Env: smoke.sh's (SMOKE_CLI, SMOKE_HOST_SERVER, SMOKE_APP_SERVER), and
#   MONKEY   "killed [<case> ...]" (killed.py), "user [<seed> [<minutes>]]" (user.py), or empty for both,
#            the user with a new seed (printed) for 20 minutes
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
APK=$1
OUT=$2
mkdir -p "$OUT"
[[ ${MONKEY:-} =~ ^planted ]] || [[ ${MONKEY:-} =~ ^((killed)(\ [a-z_ -]+)?|user(\ [0-9]{1,10}(\ [0-9]{1,3})?)?)?$ ]] || { echo "not what it can do: $MONKEY" >&2; exit 2; }
read -ra asked <<< "${MONKEY:-all}"
part=${asked[0]}
cases=() seed=$((RANDOM * 32768 + RANDOM)) minutes=20
if [ "$part" = planted ]; then :; elif [ "$part" = killed ]; then cases=("${asked[@]:1}"); else seed=${asked[1]:-$seed} minutes=${asked[2]:-$minutes}; fi
# shellcheck source=../smoke/lib.sh
. "$HERE/../smoke/lib.sh"

finish() {
  local code=$?
  adb logcat -d -b main,system,crash > "$OUT/logcat.txt" 2> /dev/null || true
  if [ "$code" -ne 0 ]; then
    shot zz-last 2> /dev/null || true
    echo "the app's warnings:"
    grep -E " [WE] Ensydo[A-Za-z]* *:" "$OUT/logcat.txt" | tail -40 || true
  fi
  adb emu kill > /dev/null 2>&1 || true
  exit "$code"
}
trap finish EXIT

# The hand on the phone, built while the emulator boots.
hand() {
  local tools android
  tools=$(printf '%s\n' "$SDK"/build-tools/* | sort -V | tail -1)
  android=$(printf '%s\n' "$SDK"/platforms/android-*/android.jar | sort -V | tail -1)
  mkdir -p "$OUT/hand"
  javac --release 17 -nowarn -cp "$android" -d "$OUT/hand" "$HERE/Hand.java"
  "$tools/d8" --min-api 26 --lib "$android" --output "$OUT/hand" "$OUT"/hand/*.class
}
data() {
  local list n
  for list in "Quiet corner" "Loud corner"; do
    "${cli[@]}" list add "$list"
    for n in One Two Three Four; do "${cli[@]}" add "Qu${n,,}${list%% *}x" --list "$list"; done
  done
  for n in Five Six Seven; do "${cli[@]}" add "Qu${n,,}Inboxx"; done
}
new_account
(hand && data) > "$OUT/setup.log" 2>&1 &
setup=$!
boot_emulator
as_root
device cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural
# The on-screen keyboard, though the emulator has a hardware one.
device settings put secure show_ime_with_hard_keyboard 1
install_app "$APK"
wait "$setup" || { echo "the setup failed:" >&2; tail -20 "$OUT/setup.log" >&2; exit 1; }
adb push "$OUT/hand/classes.dex" /data/local/tmp/hand.dex > /dev/null
rm -r "$OUT/hand"
device am start -W -n "$PKG/com.ensydo.nativeapp.MainActivity" > /dev/null
sign_in "" QusevenInboxx
sleep 3

export MONKEY_APP=$PKG MONKEY_OUT=$OUT MONKEY_APP_SERVER=$app_server MONKEY_HOST_SERVER=$host_server
# The bugs put in on purpose (Planted.kt): each must make its test fail, and none of them must not.
missed=0
planted() { # <bug> <words the failure says> <test ...>
  local bug=$1 says=$2 code=0
  shift 2
  adb shell am force-stop "$PKG"
  adb shell "setprop debug.ensydo.bug $bug"
  mkdir -p "$OUT/$bug"
  MONKEY_OUT="$OUT/$bug" timeout 900 python3 -B "$HERE/$1.py" "${@:2}" > "$OUT/$bug.log" 2>&1 || code=$?
  if [ "$bug" = none ]; then [ "$code" = 0 ] || missed=1; elif [ "$code" = 0 ] || ! grep -qE "$says" "$OUT/$bug.log"; then missed=1; fi
  echo "=== $bug: exit $code"
  tail -25 "$OUT/$bug.log"
}
case "${asked[1]:-}" in
  killed)
    planted none "" killed title-ended list_page checklist_line unsent-ended
    planted title "BROKEN  title-[a-z]*: the open task" killed title
    planted card "BROKEN  checklist_line-ended: the checklist line being typed is gone" killed checklist_line
    planted line "BROKEN  checklist_line-died: the checklist line being typed is gone" killed checklist_line-died
    planted page "BROKEN  list_page-ended: the page" killed list_page
    planted tick "BROKEN  unsent-ended: the core never had" killed unsent-ended ;;
  hang) for n in 2 5 6; do planted hang "crashed or hung" user --seed "$n" --minutes 8; mv "$OUT/hang" "$OUT/hang-$n"; mv "$OUT/hang.log" "$OUT/hang-$n.log"; done ;;
  *)
    planted crash "crashed or hung" user --seed 1 --minutes 8
    planted hang "crashed or hung" user --seed 2 --minutes 8
    planted stuck "stuck|stayed open" user --seed 3 --minutes 8
    planted undo "the core has something else" user --seed 4 --minutes 8 ;;
esac
exit "$missed"
