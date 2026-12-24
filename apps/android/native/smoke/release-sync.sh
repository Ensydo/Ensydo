#!/usr/bin/env bash
# Start without an account, tasks with attachments, Start syncing: into a new account made in the
# app, then into an account that has a task: release-sync.sh <apk> <out dir>
set -euo pipefail
APK=$1
OUT=$2
mkdir -p "$OUT"
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
# shellcheck source=release-lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/release-lib.sh"

start_syncing() {
  tap nav-browse
  sleep 1
  tap account-open
  sleep 1
  tap open-settings
  tap settings-start-sync
  see 'resource-id="start-login"' 180
}
local_tasks() {
  tap start-go
  add_task "Phone task one"
  add_task "Phone task two"
  share_file "$OUT/big.bin" application/octet-stream
  # Its card closed: with one open, the next share's doesn't open over it.
  adb shell input keyevent KEYCODE_BACK
  sleep 2
  share_file "$OUT/small.txt" text/plain
  restart
  for t in "${mine[@]}"; do see "$t"; done
}
mine=("Phone task one" "Phone task two" big.bin small.txt)
files
new_account
"${cli[@]}" add "Task from the CLI"
home=$XDG_CONFIG_HOME

boot
install_app "$APK"
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
see 'resource-id="start-go"'

local_tasks
shot 01-local
start_syncing
sign_up
for t in "${mine[@]}"; do see "$t" 120; done
shot 02-new-account
sleep 20
second_device "$new_email"
for t in "${mine[@]}"; do cli_sees "$t"; done
same_file big.bin big.bin
same_file small.txt small.txt
once_each "${mine[@]}"
one_inbox
restart
for t in "${mine[@]}"; do see "$t"; done
report "started without an account, Start syncing into a new account: every task once on the phone after a restart and on the second device, one Inbox, 3 MB and a small file byte for byte"

rm -f "$OUT"/got-*
cleared
local_tasks
start_syncing
sign_in "" 'resource-id="local-tasks-add"'
tap local-tasks-add
for t in "${mine[@]}" "Task from the CLI"; do see "$t" 120; done
shot 03-old-account
export XDG_CONFIG_HOME=$home
for t in "${mine[@]}"; do cli_sees "$t"; done
same_file big.bin big.bin
same_file small.txt small.txt
once_each "${mine[@]}" "Task from the CLI"
one_inbox
restart
for t in "${mine[@]}" "Task from the CLI"; do see "$t"; done
report "Start syncing into an account with a task of its own: the same, all there once, one Inbox, the files byte for byte"
echo "start syncing: passed"
