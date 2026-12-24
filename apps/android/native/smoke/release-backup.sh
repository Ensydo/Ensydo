#!/usr/bin/env bash
# Get started's Turn on backups, without an account: release-backup.sh <apk> <out dir>
set -euo pipefail
APK=$1
OUT=$2
mkdir -p "$OUT"
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
# shellcheck source=release-lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/release-lib.sh"

boot
install_app "$APK"
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
see 'resource-id="start-go"'
FOLDER=/sdcard/Documents/EnsydoBackups
adb shell mkdir -p "$FOLDER"
tap start-go
add_task "Only on this phone"
for _ in $(seq 1 10); do
  dump > "$OUT/ui.xml"
  grep -qF "Turn on backups" "$OUT/ui.xml" && break
  if grep -q 'resource-id="guide-skip"' "$OUT/ui.xml"; then
    tap guide-skip
  elif grep -q 'resource-id="start-skip"' "$OUT/ui.xml"; then
    tap start-skip
  elif grep -q 'resource-id="start-toggle"' "$OUT/ui.xml"; then
    tap start-toggle
  fi
  sleep 2
done
shot 01-backup-step
tap "Turn on backups"
sleep 3
shot 02-folder-picker
tap_re "EnsydoBackups" 20
sleep 1
tap_re "Use this folder" 20
tap_re "Allow" 20
see rk-key 60
[ "$(adb shell ls "$FOLDER" | grep -c zip || true)" = 0 ] || { echo "a backup before its key" >&2; exit 1; }
key=$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" rk-key text | tr '\n' '-' | sed 's/-$//')
tap rk-next
fill rk-confirm "$key" secret
tap rk-save
n=0
for _ in $(seq 1 30); do n=$(adb shell ls "$FOLDER" | grep -c '\.zip' || true); [ "$n" -ge 1 ] && break; sleep 2; done
[ "$n" -ge 1 ] || { echo "no backup in the folder" >&2; exit 1; }
sleep 3
shot 10-backups-on
report "Get started's Turn on backups: folder, key, then the first backup in the folder"
restart
see "Only on this phone"
[ "$(adb shell ls "$FOLDER" | grep -c '\.zip')" -ge 1 ]
newest=$(adb shell ls -t "$FOLDER" | tr -d '\r' | grep '\.zip$' | head -1)
adb pull "$FOLDER/$newest" "$OUT/backup.zip" > /dev/null
unzip -t "$OUT/backup.zip" | tail -1
echo "backup: passed"
