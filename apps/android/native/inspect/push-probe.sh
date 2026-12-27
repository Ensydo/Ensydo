#!/usr/bin/env bash
# Probe (never lands): FCM on the minified Play APK on an emulator with Play services.
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
APK=$1 OUT=$2
mkdir -p "$OUT"
. "$HERE/../smoke/lib.sh"
sql() { docker compose -p ensydo-native-smoke -f "$HERE/../smoke/compose.yaml" exec -T db psql -U ensydo -At -c "$1"; }
finish() { local code=$?; adb logcat -d -b main,system,crash > "$OUT/logcat.txt" || true; [ "$code" = 0 ] || shot zz-last || true
  grep -iE "Ensydo(Fcm|Wake|Sync|Driver)|Firebase|FCM" "$OUT/logcat.txt" | sed -E 's/[A-Za-z0-9_-]{80,}/<long>/g' | tail -80 || true
  docker logs "$(docker ps -qf name=ensydo-native-smoke-app)" 2>&1 | grep -iE "wake|fcm" | tail -30 || true; exit "$code"; }
trap finish EXIT
export IMAGE_NOTE=$IMAGE; echo "image $IMAGE"
new_account
"${cli[@]}" add "Seeded" < /dev/null
boot_emulator; as_root
device dumpsys package com.google.android.gms | grep -m1 versionName
install_app "$APK"
device am start -W -n "$PKG/com.ensydo.nativeapp.MainActivity" > /dev/null
sign_in "" "Seeded"
echo "== 1. the server's subscription (transport, token length)"
got=
for _ in $(seq 1 60); do got=$(sql "select transport, length(endpoint) from wake_subscriptions"); [ -n "$got" ] && break; sleep 3; done
echo "${got:-none}"
[[ $got == fcm\|* ]] || { echo "no fcm subscription (the message itself is tried all the same)"; }
echo "== 2. closed app, a change from the CLI"
sleep 20; kill_app; echo "pid: '$(device pidof "$PKG" || true)'"
adb logcat -c || true
"${cli[@]}" add "Woken by Google" < /dev/null
sleep 8
echo "the server tried FCM:"; docker logs "$(docker ps -qf name=ensydo-native-smoke-app)" 2>&1 | grep -iE "wake|fcm" | tail -5 || true
echo "runs before the wake: $(adb logcat -d -s EnsydoSync:I EnsydoDriver:D | grep -c Ensydo || true); pid '$(device pidof "$PKG" || true)'"
echo "== 3. the message as Play services hands it to the app"
at=$(date +%s)
device am broadcast -a com.google.android.c2dm.intent.RECEIVE -n "$PKG/com.google.firebase.iid.FirebaseInstanceIdReceiver" \
  --es t wake --es google.message_id "probe-$at" --es from probe --es google.original_priority normal --es google.delivered_priority normal
for _ in $(seq 1 60); do adb logcat -d -s EnsydoSync:I | grep -q "run " && break; sleep 1; done
adb logcat -d -s EnsydoSync:I EnsydoDriver:D | tail -20
adb logcat -d -s EnsydoSync:I | grep -q "Synced" || { echo "no sync run after the wake"; exit 1; }
echo "synced $(( $(date +%s) - at )) s after the message"
echo "== 4. offline, the app shows it"
kill_app
device cmd connectivity airplane-mode enable; adb reverse --remove-all || true
device am start -W -n "$PKG/com.ensydo.nativeapp.MainActivity" > /dev/null
see "Woken by Google" 60
shot 01-woken
echo "probe: done"
