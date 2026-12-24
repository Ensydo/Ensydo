#!/usr/bin/env bash
# The released app updated in place to the new one: release-upgrade.sh <new apk> <out dir> <old apk>
# Both signed with the same key, made for this run.
set -euo pipefail
APK=$1
OUT=$2
mkdir -p "$OUT"
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
# shellcheck source=release-lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/release-lib.sh"
OLD=$3

new_account
files
"${cli[@]}" add "Task from the CLI"
"${cli[@]}" add "Task with a file"
id=$("${cli[@]}" ls --json | python3 -c 'import json,sys; print(next(t["id"] for t in json.load(sys.stdin) if t["title"]=="Task with a file"))')
"${cli[@]}" attach "$id" "$OUT/small.txt"

boot
install_app "$OLD"
adb shell dumpsys package "$PKG" | grep -m2 -E "versionCode|versionName" | tee "$OUT/version-old.txt"
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
sign_in 01-log-in "Task from the CLI"
add_task "Added on the old version"
cli_sees "Added on the old version"

# Some settings: two of the account's, two of this phone's.
settings_page general
scroll_to settings-week-start || fail "no week start"
tap settings-week-start
tap Sunday
sleep 2
week=$(row settings-week-start)
[[ $week == *Sunday* && $week != *"("* ]] || fail "week start is: $week"
restart
settings_page appearance
tap settings-theme-dark
sleep 1
scroll_to settings-text-size || fail "no text size"
tap settings-text-size
tap Small
sleep 2
size=$(row settings-text-size)
[[ $size == *Small* ]] || fail "text size is: $size"
scroll_to settings-swipe-right || fail "no swipes"
tap settings-swipe-right
tap Tomorrow
sleep 2
swipe=$(row settings-swipe-right)
[[ $swipe == *Tomorrow* ]] || fail "swipe right is: $swipe"
shot 02-settings-old
echo "settings on the old version: week start $week, text size $size, swipe right $swipe, dark"
restart
see "Added on the old version"
shot 03-list-old

# A 3 MB file from this phone, while online: 0.710.0 takes no attachments offline, and says so.
share_file "$OUT/big.bin" application/octet-stream
adb shell input keyevent KEYCODE_BACK
same_file big.bin big.bin

# A reminder that comes after the update.
zone=$(adb shell getprop persist.sys.timezone | tr -d '\r')
due_at=$(($(adb shell date +%s | tr -d '\r') + 600))
due=$(TZ=${zone:-UTC} date -d "@$due_at" '+%Y-%m-%d %H:%M')
TZ=${zone:-UTC} "${cli[@]}" add "Reminder from before" --start "$due" --remind 0
see "Reminder from before" 150
sleep 5

offline
add_task "Added offline before the update"
sleep 5
"${cli[@]}" ls > "$OUT/cli-ls.txt"
! grep -q "Added offline" "$OUT/cli-ls.txt" || fail "the phone wasn't offline"

# --- The update -----------------------------------------------------------------------------------
adb install -r "$APK"
adb shell dumpsys package "$PKG" | grep -m2 -E "versionCode|versionName" | tee "$OUT/version-new.txt"
! cmp -s "$OUT/version-old.txt" "$OUT/version-new.txt" || fail "the version didn't change"
[ "$(adb shell date +%s | tr -d '\r')" -lt "$due_at" ] || fail "too slow: the reminder's time passed before the update"
all=("Task from the CLI" "Task with a file" "Added on the old version" "Reminder from before" "Added offline before the update" "big.bin")
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
for t in "${all[@]}"; do see "$t" 90; done
! grep -q 'resource-id="start-login"' "$OUT/ui.xml" || fail "logged out by the update"
shot 04-updated-offline
report "updated from $(tr -d '\r\n' < "$OUT/version-old.txt" | tr -s ' ') to $(tr -d '\r\n' < "$OUT/version-new.txt" | tr -s ' '): still logged in, every task there, opened offline"

online
cli_sees "Added offline before the update"
same_file big.bin big.bin
same_file small.txt "Task with a file"
once_each "${all[@]}"
report "the task added offline before the update arrived on the second device, every task once, both files still there byte for byte"
"${cli[@]}" add "Added after the update"
see "Added after the update" 180
one_inbox
tap "Task with a file"
see "small.txt"
shot 05-card
adb shell input keyevent KEYCODE_BACK
restart
for t in "${all[@]}" "Added after the update"; do see "$t"; done
report "both ways after the update, one Inbox, the attachment on its card, all there after a restart"

adb shell input keyevent KEYCODE_HOME
sleep 2
adb shell am kill "$PKG"
fired=
for _ in $(seq 1 300); do
  adb shell dumpsys notification --noredact | grep -qF "android.title=String (Reminder from before)" && fired=1 && break
  sleep 3
done
[ -n "$fired" ] || fail "the reminder set before the update never showed"
adb shell cmd statusbar expand-notifications
sleep 2
shot 06-reminder
adb shell cmd statusbar collapse
report "the reminder set before the update came, with the app's process gone"

restart
sleep 3
settings_page general
scroll_to settings-week-start || fail "no week start"
got=$(row settings-week-start)
[ "$got" = "$week" ] || fail "week start is $got, was $week"
restart
settings_page appearance
shot 07-settings-new
grep -E -o '<node [^>]*settings-theme-dark[^>]*>' "$OUT/ui.xml" || true
scroll_to settings-text-size || fail "no text size"
got=$(row settings-text-size)
[ "$got" = "$size" ] || fail "text size is $got, was $size"
scroll_to settings-swipe-right || fail "no swipes"
got=$(row settings-swipe-right)
[ "$got" = "$swipe" ] || fail "swipe right is $got, was $swipe"
shot 08-settings-new
python3 "$SMOKE/dark.py" "$OUT/08-settings-new.png" || fail "the theme isn't dark any more"
report "the settings are as before the update: dark, text size $size, week start $week, swipe right $swipe"
echo "upgrade: passed"
