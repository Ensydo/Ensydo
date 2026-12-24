#!/usr/bin/env bash
# The backup path of a phone without a server, end to end on the emulator (fYlVvK8D): its backups
# are the only copy. No server, no network (airplane mode).
#   apps/android/native/smoke/backup.sh <apk> <out dir>
# 1. A local profile (DevSwitch LocalMode, written into the app's prefs as root before its first
#    start) with tasks and three attachments picked through the system picker, one of 60 MB.
# 2. The recovery key noted (Download backup), a folder picked through the system's folder picker.
# 3. The daily backup runs in the background: the app's process gone, the clock a day on, the
#    job forced; a new zip lands in the folder.
# 4. Uninstalled, installed again, restored from that zip with the recovery key: every task back,
#    and every attachment's bytes as they went in (sha256 of the plaintext the app opens).
# 5. The folder deleted, then its access withdrawn: what the next runs do and what the user sees;
#    the tasks and the backups made before are still there.
set -euo pipefail
APK=$1
OUT=$2
mkdir -p "$OUT"
export SMOKE_CLI=true SMOKE_HOST_SERVER=none SMOKE_APP_SERVER=none
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

report() { echo "$*" | tee -a "$OUT/backup.txt"; if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- $*" >> "$GITHUB_STEP_SUMMARY"; fi; }
DATA=/data/data/$PKG
FOLDER=/sdcard/Download/EnsydoBackups

finish() {
  local code=$?
  # A device that never came up: adb would wait for it for ever.
  if timeout 10 adb get-state > /dev/null 2>&1; then
    timeout 60 adb logcat -d -b main,system,crash > "$OUT/logcat.txt" 2>/dev/null || true
    shot zz-last 2>/dev/null || true
  fi
  touch "$OUT/logcat.txt"
  if [ "$code" -ne 0 ]; then
    local last="$OUT/ui-missing.xml"
    [ -s "$last" ] || last="$OUT/ui.xml"
    if [ -s "$last" ]; then
      echo "the screen showed:"
      python3 "$SMOKE/uitexts.py" "$last" || true
    fi
    echo "the app's warnings:"
    grep -E " [WE] Ensydo[A-Za-z]* *:" "$OUT/logcat.txt" | tail -60 || true
  fi
  if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then
    echo "the app crashed:"
    grep -A 30 "FATAL EXCEPTION" "$OUT/logcat.txt" | head -60
    code=1
  fi
  timeout 20 adb emu kill > /dev/null 2>&1 || true
  exit $code
}
trap finish EXIT

# Taps the first node whose text or content-desc matches the regex $1 (case ignored), up to $2 s.
tap_re() {
  local end=$((SECONDS + ${2:-30})) at
  while [ "$SECONDS" -lt "$end" ]; do
    dump > "$OUT/ui.xml"
    at=$(python3 - "$OUT/ui.xml" "$1" <<'PY'
import html, re, sys
xml = open(sys.argv[1], encoding="utf-8").read()
want = re.compile(sys.argv[2], re.I)
for m in re.finditer(r"<node [^>]*>", xml):
    a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(0)))
    if a.get("enabled") == "false":
        continue
    if any(want.fullmatch(html.unescape(a.get(k, ""))) for k in ("text", "content-desc", "resource-id")):
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", a["bounds"]))
        print((x1 + x2) // 2, (y1 + y2) // 2)
        break
PY
)
    if [ -n "$at" ]; then
      # shellcheck disable=SC2086 # "x y"
      adb shell input tap $at
      return 0
    fi
    sleep 1
  done
  echo "not found: /$1/" >&2
  cp "$OUT/ui.xml" "$OUT/ui-missing.xml"
  return 1
}
has_re() { dump > "$OUT/ui.xml"; python3 - "$OUT/ui.xml" "$1" <<'PY'
import html, re, sys
xml = open(sys.argv[1], encoding="utf-8").read()
want = re.compile(sys.argv[2], re.I)
for m in re.finditer(r"<node [^>]*>", xml):
    a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(0)))
    if any(want.fullmatch(html.unescape(a.get(k, ""))) for k in ("text", "content-desc", "resource-id")):
        sys.exit(0)
sys.exit(1)
PY
}
texts() { dump > "$OUT/ui.xml"; python3 "$SMOKE/uitexts.py" "$OUT/ui.xml"; }

# LocalMode on and Developer shown, in the app's own prefs, before its first start.
local_mode_on() {
  as_root
  local uid
  uid=$(adb shell stat -c %u "$DATA" | tr -d '\r')
  adb shell "mkdir -p $DATA/shared_prefs && echo '<?xml version=\"1.0\" encoding=\"utf-8\" standalone=\"yes\" ?><map><boolean name=\"shown\" value=\"true\" /><set name=\"on\"><string>local-mode</string></set></map>' > $DATA/shared_prefs/developer.xml && chown -R $uid:$uid $DATA/shared_prefs && chmod 771 $DATA/shared_prefs && chmod 660 $DATA/shared_prefs/developer.xml && restorecon -R $DATA/shared_prefs"
}

# In a system picker (DocumentsUI): goes to the Downloads root, then into the folders named in "$@".
picker_to() {
  sleep 2
  if has_re "Show roots"; then
    tap_re "Show roots" 10
    sleep 1
    tap_re "Downloads?" 20
  else
    # A folder picker can open on the device's storage with no roots drawer: Download is in its list.
    tap_re "Download" 20
  fi
  sleep 2
  local f
  for f in "$@"; do
    if ! tap_re "$f" 10; then
      # The Downloads root doesn't list it: the device's storage, then Download.
      if has_re "Show roots"; then
        tap_re "Show roots" 10
        tap_re "(sdk_gphone.*|Android SDK.*|Internal storage|.*x86_64.*)" 10
        sleep 1
      fi
      tap_re "Download" 10
      sleep 1
      tap_re "$f" 10
    fi
    sleep 1
  done
}

# The app's settings, Your data (dataPage: Backup comes first).
open_backup() {
  tap nav-browse
  sleep 1
  tap account-open
  sleep 1
  tap open-settings
  sleep 1
  tap settings-section-data
  sleep 1
  for _ in $(seq 1 12); do
    has_re "backup-download" && break
    adb shell input swipe 540 1800 540 700 300
    sleep 1
  done
  has_re "backup-download" || { echo "no Backup in Your data" >&2; cp "$OUT/ui.xml" "$OUT/ui-missing.xml"; return 1; }
}
# Back to the list from settings.
leave_settings() { for _ in 1 2 3 4; do adb shell input keyevent KEYCODE_BACK; sleep 1; done; adb shell am start -W -n "$PKG/.MainActivity" > /dev/null; sleep 2; }
scroll_to() { for _ in $(seq 1 12); do has_re "$1" && return 0; adb shell input swipe 540 1700 540 900 300; sleep 1; done; has_re "$1"; }

# The plaintexts the app writes when an attachment opens: their sha256s, appended to $1.
plain_hashes() { adb shell "find $DATA/cache -name '*.plain' -exec sha256sum {} \\;" 2>/dev/null | awk '{print $1}' >> "$1" || true; }

# --- The test files -------------------------------------------------------------------------
files=$(mktemp -d)
python3 - "$files" <<'PY'
import os, struct, sys, zlib
d = sys.argv[1]
def png(w, h):
    raw = b"".join(b"\0" + bytes(v for x in range(w) for v in ((x * 7 + y * 3) % 256, (x * y) % 256, (y * 5) % 256)) for y in range(h))
    chunk = lambda t, b: struct.pack(">I", len(b)) + t + b + struct.pack(">I", zlib.crc32(t + b) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
open(os.path.join(d, "backup-photo.png"), "wb").write(png(400, 300))
open(os.path.join(d, "backup-notes.pdf"), "wb").write(b"%PDF-1.4\n" + os.urandom(200_000))
with open(os.path.join(d, "backup-large.bin"), "wb") as f:
    for _ in range(60):
        f.write(os.urandom(1 << 20))
PY
(cd "$files" && sha256sum backup-* | tee "$OUT/originals.sha256")

boot_emulator
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
# A phone without a server: nothing reaches the network.
adb shell cmd connectivity airplane-mode enable
adb shell settings put global auto_time 0
install_app "$APK"
local_mode_on
adb shell mkdir -p "$FOLDER"
for f in "$files"/backup-*; do adb push -q "$f" /sdcard/Download/; done
adb shell content call --uri content://media --method scan_volume --arg external_primary > /dev/null 2>&1 || true

# --- 1. A local profile, tasks, attachments ---------------------------------------------------
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
tap start-go
sleep 3
shot 01-local-profile
titles=("Backup task one" "Backup task two" "Backup task three" "Backup task with files")
for t in "${titles[@]}"; do
  tap new-task
  fill new-task-input "$t"
  tap new-task-save
  see "$t"
done
id=$(task_id "Backup task with files") || { echo "no row for the task with files" >&2; exit 1; }
tap "task-$id"
for f in backup-photo.png backup-notes.pdf backup-large.bin; do
  hide_keyboard
  # The band's paperclip where it's chosen for the band, else ⋯ → Attach a file.
  if has_re detail-attach; then tap detail-attach; else tap detail-more; tap menu-attach; fi
  # The menu is a popup, whose tags uiautomator doesn't see: by its text.
  tap_re "Files|Dateien"
  picker_to
  tap_re "$f" 20
  # Back in the app: the file is read and sealed (60 MB takes a while).
  sleep 5
done
# Sealed into the app's files (the card shows only those in sight): one .local each.
local_count() { adb shell "find $DATA -name '*.local'" 2>/dev/null | grep -c '\.local' || true; }
for _ in $(seq 1 90); do [ "$(local_count)" -ge 3 ] && break; sleep 2; done
shot 02-attached
n=$(local_count)
report "attachments sealed in the app: $n (3 picked)"
[ "$n" -ge 3 ] || { echo "the app holds $n attachments, not 3" >&2; exit 1; }
close_card() { hide_keyboard; adb shell input keyevent KEYCODE_BACK; sleep 2; }
close_card
adb shell "find $DATA -name '*.local' -exec ls -l {} \\;" | tee "$OUT/local-before.txt"

# --- 2. The recovery key, the folder ----------------------------------------------------------
open_backup
shot 03-backup-section
tap backup-download
# The key shows once; it's read off the screen (FLAG_SECURE keeps it out of screenshots only).
see "rk-key" 60
key=$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" rk-key text | tr '\n' '-' | sed 's/-$//')
[ -n "$key" ] || { echo "no recovery key on the sheet" >&2; exit 1; }
report "recovery key shown: ${#key} characters"
tap rk-next
fill rk-confirm "$key" secret
tap rk-save
# Then the first backup is saved as a file: the system's Save, in Downloads.
sleep 3
picker_to
tap_re "Save" 20
sleep 5
scroll_to "backup-choose-folder" || { echo "no folder row after the key was noted" >&2; exit 1; }
shot 04-key-noted
tap backup-choose-folder
picker_to EnsydoBackups
tap_re "Use this folder" 20
tap_re "Allow" 20
sleep 3
# The first backup into it: the job runs at once when it's set; else Back up now.
if ! scroll_to "backup-last"; then
  sleep 30
  scroll_to "backup-last" || { tap backup-now; sleep 20; }
fi
scroll_to "backup-last" || { echo "no backup in the folder after picking it" >&2; exit 1; }
shot 05-folder-picked
adb shell ls -l "$FOLDER" | tee "$OUT/folder-1.txt"
first=$(adb shell ls "$FOLDER" | tr -d '\r' | grep -c '^ensydo-backup-.*\.zip$' || true)
report "backups in the folder after picking it: $first"
[ "$first" -ge 1 ] || { echo "no backup file in the folder" >&2; exit 1; }

# --- 3. The daily backup in the background -----------------------------------------------------
leave_settings
adb shell input keyevent KEYCODE_HOME
sleep 2
adb shell am kill "$PKG"
sleep 2
[ -z "$(adb shell pidof "$PKG" | tr -d '\r')" ] || { adb shell am force-stop "$PKG"; echo "(force-stopped: am kill left it)"; }
# A day on (25 h), as the device's clock.
next=$(( $(adb shell date +%s | tr -d '\r') + 25 * 3600 ))
adb shell date -u "$(date -u -d "@$next" +%m%d%H%M%Y.%S)" > /dev/null
adb shell dumpsys jobscheduler > "$OUT/jobs.txt"
jobs=$(grep -oE "#u0a[0-9]+/[0-9]+.*$PKG/androidx.work.impl.background.systemjob.SystemJobService" "$OUT/jobs.txt" | sed -E 's/#u0a[0-9]+\/([0-9]+).*/\1/' | sort -u)
report "WorkManager jobs of the app: $(echo "$jobs" | tr '\n' ' ')"
for j in $jobs; do adb shell cmd jobscheduler run -f "$PKG" "$j" > /dev/null 2>&1 || true; done
second=$first
for _ in $(seq 1 60); do
  second=$(adb shell ls "$FOLDER" | tr -d '\r' | grep -c '^ensydo-backup-.*\.zip$' || true)
  [ "$second" -gt "$first" ] && break
  # A file renamed by the next run keeps the count: the newest file's time says it.
  sleep 5
done
adb shell ls -l "$FOLDER" | tee "$OUT/folder-2.txt"
activity=$(adb shell dumpsys activity activities | grep -c "$PKG/.MainActivity" || true)
report "after the background run: $second backups in the folder (before: $first); the app's activity records: $activity"
grep -E "EnsydoBackup" <(adb logcat -d) | tail -5 || true
[ "$second" -gt "$first" ] || ! diff -q "$OUT/folder-1.txt" "$OUT/folder-2.txt" > /dev/null || { echo "the background run wrote no backup" >&2; exit 1; }
zip=$(adb shell ls -t "$FOLDER" | tr -d '\r' | grep '^ensydo-backup-.*\.zip$' | head -1)
adb pull -q "$FOLDER/$zip" "$OUT/$zip"
report "newest backup: $zip, $(stat -c %s "$OUT/$zip") bytes"
unzip -l "$OUT/$zip" | tee "$OUT/zip-list.txt" | tail -3

# --- 4. A fresh install, restored ----------------------------------------------------------------
adb uninstall "$PKG" > /dev/null
install_app "$APK"
local_mode_on
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
tap start-restore
tap restore-pick
picker_to EnsydoBackups
tap_re "$zip" 20
see "restore-key" 30
fill restore-key "$key" secret
tap restore-run
# A first restore opens the new profile (its sheet closes, no result); its attachments go in behind it.
for _ in $(seq 1 120); do has_re "restore-result|list-title|restore-error" && break; sleep 5; done
shot 06-restored
texts | tee "$OUT/restore-result.txt"
grep -q 'resource-id="restore-files-failed"' "$OUT/ui.xml" && { echo "attachments failed to restore" >&2; exit 1; }
grep -q 'resource-id="restore-error"' "$OUT/ui.xml" && { echo "the restore failed" >&2; exit 1; }
has_re restore-result && tap restore-close
for _ in $(seq 1 90); do [ "$(local_count)" -ge 3 ] && break; sleep 2; done
report "attachments sealed after the restore: $(local_count)"
sleep 3
missing=0
for t in "${titles[@]}"; do see "$t" 30 || missing=$((missing + 1)); done
report "tasks back after the restore: $(( ${#titles[@]} - missing )) of ${#titles[@]}"
if [ "$missing" != 0 ]; then
  # Data or screen: the app started again on the restored profile.
  shot 06b-missing
  adb shell am force-stop "$PKG"
  adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
  sleep 5
  again=0
  for t in "${titles[@]}"; do see "$t" 30 > /dev/null && again=$((again + 1)); done
  shot 06c-restarted
  report "after the app started again: $again of ${#titles[@]}"
  tap nav-browse && sleep 2 && shot 06d-browse
  report "Browse: $(texts | tr '\n' ' ' | cut -c1-600)"
  exit 1
fi
adb shell "find $DATA -name '*.local' -exec ls -l {} \\;" | tee "$OUT/local-after.txt"
# Each attachment opened: the plaintext the app writes for it, hashed.
: > "$OUT/restored.sha256"
id=$(task_id "Backup task with files") || exit 1
tap "task-$id"
sleep 2
for name in backup-photo.png backup-notes.pdf backup-large.bin; do
  has_re "card-title" || { tap "task-$id"; sleep 2; }
  # Each by its "Open <name>", scrolled into sight in the card.
  scroll_to "Open $name" || { echo "no attachment $name to open" >&2; continue; }
  tap_re "Open $(printf '%s' "$name" | sed 's/\./\\./g')" 10
  for _ in $(seq 1 30); do
    adb shell "find $DATA/cache -name '*.plain'" | grep -q . && break
    sleep 2
  done
  sleep 3
  plain_hashes "$OUT/restored.sha256"
  shot "07-open-$name"
  adb shell input keyevent KEYCODE_BACK
  sleep 2
  adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
  sleep 2
done
sort -u "$OUT/restored.sha256" -o "$OUT/restored.sha256"
same=0
while read -r h name; do
  if grep -qx "$h" "$OUT/restored.sha256"; then same=$((same + 1)); report "byte for byte: $name"; else report "NOT the same after the restore: $name"; fi
done < "$OUT/originals.sha256"
report "attachments identical after the restore: $same of 3"

# --- 5. The folder gone ------------------------------------------------------------------------
# On the restored profile: a folder of its own, a backup, then the folder deleted.
# Back out of the card to the list.
for _ in 1 2 3 4; do has_re nav-browse && break; close_card; done
adb shell mkdir -p "$FOLDER-2"
open_backup
scroll_to "backup-choose-folder"
tap backup-choose-folder
picker_to EnsydoBackups-2
tap_re "Use this folder" 20
tap_re "Allow" 20
sleep 5
scroll_to "backup-last" || { tap backup-now; sleep 20; }
before=$(adb shell ls "$FOLDER-2" | tr -d '\r' | grep -c '\.zip$' || true)
report "restored profile: $before backups in its new folder"
leave_settings
adb shell rm -rf "$FOLDER-2"
adb shell input keyevent KEYCODE_HOME
adb shell am kill "$PKG"
next=$(( $(adb shell date +%s | tr -d '\r') + 25 * 3600 ))
adb shell date -u "$(date -u -d "@$next" +%m%d%H%M%Y.%S)" > /dev/null
adb logcat -c
adb shell dumpsys jobscheduler > "$OUT/jobs-2.txt"
jobs=$(grep -oE "#u0a[0-9]+/[0-9]+.*$PKG/androidx.work.impl.background.systemjob.SystemJobService" "$OUT/jobs-2.txt" | sed -E 's/#u0a[0-9]+\/([0-9]+).*/\1/' | sort -u)
for j in $jobs; do adb shell cmd jobscheduler run -f "$PKG" "$j" > /dev/null 2>&1 || true; done
sleep 60
report "folder deleted, the background run logged: $(adb logcat -d -s EnsydoBackup:* | grep -v '^-' | tail -3 | tr '\n' ' ')"
report "notifications of the app: $(adb shell dumpsys notification --noredact | grep -c "pkg=$PKG" || true)"
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
sleep 2
open_backup
scroll_to "backup-folder" || true
shot 08-folder-deleted
report "Settings › Backup with the folder deleted: $(texts | grep -iE 'folder|backup|couldn' | tr '\n' ' ' | cut -c1-400)"
leave_settings
for t in "${titles[@]}"; do see "$t" 30 > /dev/null || { echo "lost after the folder went: $t" >&2; exit 1; }; done
report "tasks still there after the folder went: ${#titles[@]}"
old=$(adb shell ls "$FOLDER" | tr -d '\r' | grep -c '\.zip$' || true)
report "the first folder's backups still there: $old"

# Access withdrawn: the persisted grant taken away (what a provider's sign-out or Clear storage does).
adb shell cmd uri_grants 2>&1 | head -3 > "$OUT/uri-grants-help.txt" || true
report "uri_grants command: $(head -1 "$OUT/uri-grants-help.txt")"
