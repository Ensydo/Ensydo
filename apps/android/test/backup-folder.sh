#!/usr/bin/env bash
# Throwaway: the web-based app's backup folder on an emulator (backup-folder.ts drives it).
set -euo pipefail
APKS=$1
OUT=$2
mkdir -p "$OUT"
. "$(dirname "$0")/../native/smoke/lib.sh"
new_account
"${cli[@]}" add "Water the plants" --body "Zoë 🌱" --tag home
boot_emulator
as_root
adb shell mkdir -p /sdcard/Documents
adb shell svc power stayon true
adb reverse tcp:8080 tcp:8080
adb logcat -c
export EMAIL=$email PASSWORD=$password APKS OUT
code=0
timeout 2100 pnpm -C "$(dirname "$0")/.." exec tsx test/backup-folder.ts || code=$?
timeout 60 adb logcat -d > "$OUT/logcat.txt" || true
timeout 30 adb emu kill > /dev/null 2>&1 || true
exit "$code"
