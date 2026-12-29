#!/usr/bin/env bash
# A random user on the real native app, and the app killed at any moment (README.md here): boots the emulator, signs
# the app in to a small account, runs both and leaves what they saw in <out>.
#   apps/android/native/monkey/run.sh <apk> <out dir>
# Env: smoke.sh's (SMOKE_CLI, SMOKE_HOST_SERVER, SMOKE_APP_SERVER), and
#   MONKEY   "killed [<case> ...]" (killed.py), "together [<case> ...]" (together.py, only when asked for),
#            "user [<seed> [<minutes>]]" (user.py), or empty for killed.py and user.py,
#            the user with a new seed (printed) for 20 minutes
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
APK=$1
OUT=$2
mkdir -p "$OUT"
[[ ${MONKEY:-} =~ ^((killed|together)(\ [a-z_ -]+)?|user(\ [0-9]{1,10}(\ [0-9]{1,3})?)?)?$ ]] || { echo "not what it can do: $MONKEY" >&2; exit 2; }
read -ra asked <<< "${MONKEY:-all}"
part=${asked[0]}
cases=() seed=$((RANDOM * 32768 + RANDOM)) minutes=20
if [ "$part" = killed ] || [ "$part" = together ]; then cases=("${asked[@]:1}"); else seed=${asked[1]:-$seed} minutes=${asked[2]:-$minutes}; fi
# With swiftshader_indirect the emulator itself crashed (its old SwiftShader read past a texture) when the
# search opened on a phone on its side, three times out of three (8nq2R9Xq); dev/android-smoke.sh uses this too.
export SMOKE_GPU=swangle_indirect
# shellcheck source=../smoke/lib.sh
. "$HERE/../smoke/lib.sh"

finish() {
  local code=$?
  # (Without a phone adb would wait for one until the job's time is up.)
  # ($booted is boot_emulator's.)
  if [ -z "${booted:-}" ]; then
    timeout 10 adb emu kill > /dev/null 2>&1 || true
    exit "$code"
  fi
  if ! timeout 60 adb wait-for-device; then
    echo "the emulator itself is gone. Unless something above was broken before that, it says nothing about the app: run it again. Its last words:" >&2
    tail -5 "$OUT/emulator.log" >&2 || true
    exit $((code ? code : 1))
  fi
  adb logcat -d -b main,system,crash > "$OUT/logcat.txt" 2> /dev/null || true
  if [ "$code" -ne 0 ]; then
    shot zz-last 2> /dev/null || true
    echo "the app's warnings:"
    grep -E " [WE] Ensydo[A-Za-z]* *:" "$OUT/logcat.txt" | tail -40 || true
  fi
  # The whole log: phone.py reads it only from where it starts, and its connection can drop.
  if grep -E "ANR in $PKG\\b|Process: $PKG\\b|>>> $PKG\\b" "$OUT/logcat.txt"; then
    echo "the app crashed or hung (above; more in logcat.txt)"
    code=1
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
# On a slow emulator "Messages isn't responding" came up over the sign-in. A crash or hang of our own app is read
# from the log (phone.py, finish), not from its dialog.
device settings put global hide_error_dialogs 1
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
failed=0
if [ "$part" = together ]; then
  python3 -B "$HERE/together.py" "${cases[@]}" 2>&1 | tee "$OUT/together.log" || failed=1
  exit "$failed"
fi
if [ "$part" != user ]; then
  python3 -B "$HERE/killed.py" "${cases[@]}" 2>&1 | tee "$OUT/killed.log" || failed=1
fi
if [ "$part" != killed ]; then
  # What the kills left in the account is the user's to start from.
  python3 -B "$HERE/user.py" --seed "$seed" --minutes "$minutes" 2>&1 | tee "$OUT/user.log" || failed=1
fi
exit "$failed"
