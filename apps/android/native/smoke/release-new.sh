#!/usr/bin/env bash
# A new account made in the app: one Inbox, its first task kept, both on a second device; then
# another whose first task is added offline before its first sync: release-new.sh <apk> <out dir>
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
sign_up
add_task "First task"
shot 01-first-task
sleep 20
second_device "$new_email"
cli_sees "First task" Inbox
one_inbox
once_each "First task"
"${cli[@]}" add "Task from the CLI"
see "Task from the CLI" 180
restart
for t in "First task" "Task from the CLI"; do see "$t"; done
tap nav-browse
sleep 2
shot 02-browse
dump > "$OUT/browse.xml"
one_inbox
report "a new account made in the app: one Inbox, the first task kept after a restart and once on the second device, whose own task reached the phone"

cleared
sign_up offline
add_task "First task, offline"
sleep 5
restart
see "First task, offline"
shot 03-offline
report "a new account's first task, added offline before the first sync, is there after a restart"
online
sleep 45
second_device "$new_email"
cli_sees "First task, offline" Inbox
one_inbox
once_each "First task, offline"
"${cli[@]}" add "Second from the CLI"
see "Second from the CLI" 180
restart
for t in "First task, offline" "Second from the CLI"; do see "$t"; done
one_inbox
shot 04-online
report "back online: one Inbox, the task once on the second device, whose own task reached the phone"
echo "new account: passed"
