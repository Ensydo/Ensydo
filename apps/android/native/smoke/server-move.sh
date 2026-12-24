#!/usr/bin/env bash
# An account's backup file moves it to another account, end to end on the emulator (a1jkqT0O): the
# release APK, a real server, the CLI as the new account's second device.
#   server-move.sh <apk> <out dir>
# 1. An account signed up in the app, with tasks and two attachments; its backup saved as a file.
# 2. The app's data cleared, restored from that file, Start syncing into an account of its own task.
# 3. Every task once on the second device, the attachments byte for byte.
# 4. A phone's own tasks: Get started's Turn on backups: the folder, the key, the first backup.
set -euo pipefail
APK=$1
OUT=$2
mkdir -p "$OUT"
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

report() { echo "$*" | tee -a "$OUT/server-move.txt"; if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- $*" >> "$GITHUB_STEP_SUMMARY"; fi; }

finish() {
  local code=$?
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
    grep -E " [WE] Ensydo[A-Za-z]* *:" "$OUT/logcat.txt" | tail -40 || true
    echo "the driver's last steps:"
    grep -E " [DI] EnsydoDriver *:" "$OUT/logcat.txt" | tail -40 || true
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


restart() { adb shell am force-stop "$PKG"; adb shell am start -W -n "$PKG/.MainActivity" > /dev/null; }
add_task() { tap new-task; fill new-task-input "$1"; tap new-task-save; see "$1"; }
cleared() {
  adb shell am force-stop "$PKG"
  adb shell pm clear "$PKG" > /dev/null
  adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS
  adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
  see 'resource-id="start-go"'
}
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


# The account to move into, with a task of its own.
new_account
"${cli[@]}" add "Task from the CLI"

boot_emulator
for s in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $s 0; done
install_app "$APK"

# --- 1. The first account ------------------------------------------------------------------------
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
see 'resource-id="start-go"'
key=
open_sign_in
fill signin-server "$app_server"
hide_keyboard
tap signin-mode
new_email="smoke-old-$(date +%s)-$RANDOM@example.test"
fill signin-email "$new_email"
fill signin-password "$password" secret
shot 01-sign-up
keyed=
asked=
there=
end=$((SECONDS + 300))
while [ "$SECONDS" -lt "$end" ]; do
  dump > "$OUT/ui.xml"
  if grep -q 'resource-id="signin-error"' "$OUT/ui.xml"; then
    echo "sign-up failed: $(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" signin-error text)" >&2
    cp "$OUT/ui.xml" "$OUT/ui-missing.xml"
    exit 1
  elif grep -q 'resource-id="rk-key"' "$OUT/ui.xml"; then
    keyed=1
    key=$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" rk-key text | tr '\n' '-' | sed 's/-$//')
    tap rk-next
  elif grep -q 'resource-id="signup-submit"' "$OUT/ui.xml" && [ "$SECONDS" -ge "${asked:-0}" ]; then
    # Once: while the account is made the button still shows, and it's gone by the next look.
    tap signup-submit
    asked=$((SECONDS + 60))
  elif [ -n "$keyed" ] && grep -q 'resource-id="new-task"' "$OUT/ui.xml"; then
    there=1
    break
  fi
  sleep 2
done
[ -n "$there" ] || { echo "the first account never opened" >&2; cp "$OUT/ui.xml" "$OUT/ui-missing.xml"; exit 1; }

[ -n "$key" ] || { echo "no recovery key was read" >&2; exit 1; }
titles=("Server task one" "Server task two" "Server task three")
for t in "${titles[@]}"; do add_task "$t"; done
head -c 3000000 /dev/urandom > "$OUT/big.bin"
printf 'a small file\n' > "$OUT/small.txt"
share_file() { # <file> <type>
  local name id
  name=$(basename "$1")
  adb push "$1" "/sdcard/Download/$name" > /dev/null
  adb shell content call --uri content://media --method scan_file --arg "/storage/emulated/0/Download/$name" > /dev/null || true
  for _ in $(seq 1 20); do
    id=$(adb shell "content query --uri content://media/external/file --projection _id --where \"_display_name='$name'\"" | tr -d '\r' | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -1)
    [ -n "$id" ] && break
    sleep 1
  done
  [ -n "$id" ] || { echo "the phone doesn't list $name" >&2; return 1; }
  adb shell am start -W -n "$PKG/.MainActivity" -a android.intent.action.SEND -t "$2" \
    -d "content://media/external/file/$id" --eu android.intent.extra.STREAM "content://media/external/file/$id" \
    --grant-read-uri-permission > /dev/null
  see "$name"
  sleep 5
  shot "01-shared-$name"
}
share_file "$OUT/big.bin" application/octet-stream
# Its card closed: with one open, the next share's doesn't open over it.
adb shell input keyevent KEYCODE_BACK
sleep 2
share_file "$OUT/small.txt" text/plain
sleep 15
restart
see "${titles[0]}"
open_backup
shot 02-backup-section
tap backup-download
sleep 3
picker_to
tap_re "Save" 20
zip=
for _ in $(seq 1 60); do
  zip=$(adb shell ls /sdcard/Download | tr -d '\r' | grep '^ensydo-backup-.*\.zip$' | head -1 || true)
  [ -n "$zip" ] && [ "$(adb shell stat -c %s "/sdcard/Download/$zip" | tr -d '\r')" -gt 3000000 ] && break
  sleep 2
done
sleep 5
[ -n "$zip" ] || { echo "no backup file was saved" >&2; exit 1; }
adb pull "/sdcard/Download/$zip" "$OUT/backup.zip" > /dev/null
unzip -t "$OUT/backup.zip" > "$OUT/zip.txt"
shot 03-saved
report "the first account's backup: $(stat -c %s "$OUT/backup.zip") bytes, $(unzip -l "$OUT/backup.zip" | tail -1 | awk '{print $2}') entries"

# --- 2. A cleared phone, restored, then into the other account --------------------------------------
cleared
tap start-restore
tap restore-pick
picker_to
tap_re "$zip" 20
see restore-key 30
fill restore-key "$key" secret
tap restore-run
for t in "${titles[@]}"; do see "$t" 120; done
shot 04-restored
tap nav-browse
sleep 1
tap account-open
sleep 1
tap open-settings
tap settings-start-sync
see 'resource-id="start-login"' 180
sign_in 05-log-in 'resource-id="local-tasks-add"'
shot 06-asked
tap local-tasks-add
for t in "${titles[@]}" "Task from the CLI"; do see "$t" 120; done
shot 07-added

# --- 3. On the second device ------------------------------------------------------------------------
for t in "${titles[@]}"; do cli_sees "$t"; done
# The attachments, byte for byte, from the server on the second device.
for f in big.bin small.txt; do
  got=
  for _ in $(seq 1 60); do
    id=$("${cli[@]}" ls --json 2>/dev/null | python3 -c 'import json,sys
d=json.load(sys.stdin)
d=d if isinstance(d,list) else d.get("tasks",d.get("items",[]))
print(next((t["id"] for t in d if sys.argv[1] in t.get("title","")),""))' "$f" || true)
    if [ -n "$id" ] && "${cli[@]}" file "$id" "$f" --out "$OUT/got-$f" --force > /dev/null 2>"$OUT/cli-file.txt"; then got=1; break; fi
    sleep 3
  done
  [ -n "$got" ] || { echo "the second device never got $f" >&2; cat "$OUT/cli-file.txt" >&2; exit 1; }
  cmp "$OUT/$f" "$OUT/got-$f"
done
report "the attachments (3 MB and a small one) are on the second device, byte for byte"
"${cli[@]}" ls > "$OUT/cli-ls.txt"
for t in "${titles[@]}" big.bin small.txt "Task from the CLI"; do
  n=$(grep -cF "$t" "$OUT/cli-ls.txt" || true)
  [ "$n" = 1 ] || { echo "the second device lists \"$t\" $n times, not once" >&2; exit 1; }
done
restart
for t in "${titles[@]}" "Task from the CLI"; do see "$t"; done
! grep -q 'resource-id="local-tasks"' "$OUT/ui.xml" || { echo "asked again after the move was over" >&2; exit 1; }
report "every task is in the other account, once each, on the phone after a restart and on the second device"

# --- 4. Turn on backups, from Get started ------------------------------------------------------------
FOLDER=/sdcard/Documents/EnsydoBackups
adb shell mkdir -p "$FOLDER"
cleared
tap start-go
add_task "Only on this phone"
for _ in $(seq 1 10); do
  dump > "$OUT/ui.xml"
  grep -qE 'resource-id="start-(step-backup|later)"' "$OUT/ui.xml" && break
  if grep -q 'resource-id="start-skip"' "$OUT/ui.xml"; then tap start-skip; fi
  # The first-run guide comes before Get started.
  if grep -q 'resource-id="guide-skip"' "$OUT/ui.xml"; then tap guide-skip; elif grep -q 'resource-id="start-toggle"' "$OUT/ui.xml"; then tap start-toggle; fi
  sleep 2
done
see 'resource-id="start-later"'
shot 08-backup-card
tap start-go
sleep 3
shot 09-folder-picker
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
echo "server-move: passed"
