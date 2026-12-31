#!/usr/bin/env bash
# The native app's emulator smoke run (CI: .github/workflows/native-app.yml): an x86_64 emulator,
# the APK, a real Rust server and the CLI as a second device of the same account.
#   apps/android/native/smoke/smoke.sh <apk> <out dir>
# Env: SMOKE_CLI (the CLI's command, e.g. "node apps/cli/dist/ensydo.mjs"), SMOKE_HOST_SERVER (the
# server as this machine reaches it), SMOKE_APP_SERVER (as the emulator does: http://10.0.2.2:<port>),
# SMOKE_RUNS (cold starts to time, default 5), SMOKE_PART (what to run after signing in: `core`, the
# steps below but 5b; `attachments` and `words`, 5b's two halves; `all`, the default: all of it in one
# run. CI runs the three parts on emulators of their own, side by side). Writes screenshots, logcat and cold-start.txt to
# <out>, and the cold-start lines to $GITHUB_STEP_SUMMARY when it's set.
#
# Steps: the CLI signs up and adds a task; the app signs in (its keys come from the account's key
# blob, then live in the Keystore) and shows that task; the app adds one and ticks the CLI's, and the
# CLI sees both; the CLI adds another, and the app's next cold start, timed to the list painted,
# shows it; a reminder fires with the app's process gone, and its Done reaches the CLI; files on a
# card (attachments.sh: recordings played, pictures pasted, 30 photos scrolled and measured; the
# words in pictures found, also after a picture that breaks its reader); the
# background sync's job brings the CLI's change and its reminder with the app closed, and leaves the
# sync to the app's core while it's open; the app logs out from the account sheet (the job goes).
set -euo pipefail
APK=$1
OUT=$2
mkdir -p "$OUT"
runs=${SMOKE_RUNS:-5}
part=${SMOKE_PART:-all}
case $part in
  core | attachments | words | all) ;;
  *) echo "SMOKE_PART: core, attachments, words or all, not $part" >&2; exit 2 ;;
esac
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

new_account
"${cli[@]}" add "Task from the CLI"
if [ "$part" != core ]; then
  # shellcheck source=attachments.sh
  . "$SMOKE/attachments.sh"
  # The test files for step 5b, before the emulator boots (the words' are in words/).
  [ "$part" = words ] || media_files
fi

boot_emulator
hide_dialogs
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
install_app "$APK"

finish() {
  local code=$?
  # A stuck run: where the app's threads are, Java and native (Rust), before the logcat is read.
  if [ "$code" -ne 0 ]; then
    local pid
    pid=$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r' || true)
    if [ -n "$pid" ] && adb root > /dev/null 2>&1 && timeout 60 adb wait-for-device; then
      adb shell debuggerd -j "$pid" > "$OUT/threads-java.txt" 2>&1 || true
      adb shell debuggerd -b "$pid" > "$OUT/threads-native.txt" 2>&1 || true
    fi
  fi
  # The crash buffer too, so a crash isn't lost when the main buffer wraps.
  adb logcat -d -b main,system,crash > "$OUT/logcat.txt" 2>/dev/null || true
  shot zz-last 2>/dev/null || true
  # In the job's log too (the artifact isn't always at hand): what the screen showed, and the
  # app's warnings and the driver's last steps (kinds, paths, statuses and times; never content).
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
    grep -E " [DI] EnsydoDriver *:" "$OUT/logcat.txt" | tail -60 || true
  fi
  if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then
    echo "the app crashed:"
    grep -A 30 "FATAL EXCEPTION" "$OUT/logcat.txt" | head -60
    code=1
  fi
  if app_died "$OUT/logcat.txt"; then
    echo "the app hung or crashed (above; more in logcat.txt)"
    code=1
  fi
  adb emu kill > /dev/null 2>&1 || true
  exit $code
}
trap finish EXIT

# 1. Sign in. The first start has no session: the start screen, whose Log in opens the sign-in sheet.
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
sign_in 01-sign-in "Task from the CLI"
shot 02-list-synced

# A half of step 5b alone, on the signed-in app, and done.
if [ "$part" = attachments ] || [ "$part" = words ]; then
  attachments "$part"
  echo "smoke ($part): passed"
  exit 0
fi

# 2. Add a task in the app, and tick the CLI's.
tap new-task
# (Waits for the field's focus and reads it back: typed straight after the tap, a stray key came
# before the title once, qBTWUV44.)
fill new-task-input "Task from the phone"
tap new-task-save
see "Task from the phone"
id=$(task_id "Task from the CLI") || true
[ -n "$id" ] || { echo "no row for the CLI's task" >&2; exit 1; }
tap "check-$id"
shot 03-added-and-ticked
cli_sees "Task from the phone"
cli_sees "Task from the CLI" --done

# Step 5's reminder, set here so that its time comes nearer while steps 2 to 4 run: a task due in
# $2 seconds, at the full minute before that by the phone's clock and zone, reminded then.
remind_soon() {
  due_s=$((($(phone_time) + $2) / 60 * 60))
  TZ=${zone:-UTC} "${cli[@]}" add "$1" --start "$(TZ=${zone:-UTC} date -d "@$due_s" '+%Y-%m-%d %H:%M')" --remind 0
}
phone_time() { adb shell date +%s | tr -d '\r'; }
reminder_shown() { adb shell dumpsys notification --noredact | grep -qF "android.title=String ($1)"; }
zone=$(adb shell getprop persist.sys.timezone | tr -d '\r')
reminder="Reminder from the CLI"
remind_soon "$reminder" 210

# Rename the phone's task on its card; the CLI sees the new title.
id=$(task_id "Task from the phone") || true
[ -n "$id" ] || { echo "no row for the phone's task" >&2; exit 1; }
tap "task-$id"
fill card-title "Renamed on the phone"
tap new-task-save
# The row itself, once the card has closed (its 420 ms ride; task_id reads from a row tag on).
sleep 2
task_id "Renamed on the phone" > /dev/null || { echo "no row renamed on the phone" >&2; exit 1; }
cli_sees "Renamed on the phone"

# Give it a start on its card's When picker (Tomorrow); the CLI sees the date.
# @feature:tasks.due-date
id=$(task_id "Renamed on the phone") || true
tap "task-$id"
tap when-open
tap pick-tomorrow
shot 03b-when-picker
# (The pick is saved at its tap; the picker stays, and Back closes it, not the card under it.)
adb shell input keyevent KEYCODE_BACK
for _ in $(seq 1 15); do
  dump > "$OUT/ui.xml"
  grep -q 'resource-id="new-task-save"' "$OUT/ui.xml" && ! grep -q 'resource-id="when-page"' "$OUT/ui.xml" && break
  sleep 1
done
grep -q 'resource-id="when-page"' "$OUT/ui.xml" && { echo "Back didn't close the When picker" >&2; exit 1; }
tap new-task-save
for _ in $(seq 1 30); do
  "${cli[@]}" ls 2>/dev/null | grep -F "Renamed on the phone" | grep -q "start 20" && break
  sleep 2
done
"${cli[@]}" ls 2>/dev/null | grep -F "Renamed on the phone" | grep -q "start 20" || { echo "the CLI never saw the phone's start date" >&2; "${cli[@]}" ls >&2 || true; exit 1; }

# The keyboard closed on a card stays closed after its ⋯ moved the task, and Undo can be tapped, not a
# key over it (OUMnxrsm).
# (On a phone without keys of its own: with some the field keeps the focus, on purpose.)
# @feature:tasks.move
as_root
no_keys || { echo "the emulator keeps its hardware keyboard" >&2; exit 1; }
"${cli[@]}" list add "Errands"
"${cli[@]}" add "Moved with the keyboard closed"
see "Moved with the keyboard closed" 150
# (The message stays as long as this emulator needs to find its Undo.)
adb shell settings put secure accessibility_interactive_ui_timeout_ms 60000
id=$(task_id "Moved with the keyboard closed") || true
[ -n "$id" ] || { echo "no row for the task to move" >&2; exit 1; }
tap "task-$id"
tap notes-row-0
keyboard_up || { echo "no keyboard in the notes" >&2; exit 1; }
type_text "Two stamps"
# (Android only brings a closed keyboard back in an app that was left while it was open.)
leave_and_return
keyboard_up || { echo "no keyboard in the notes after coming back to the app" >&2; exit 1; }
# (Up for longer than KEYBOARD_CALM_MS: sooner, the app doesn't take it for closed by the person.)
sleep 2
hide_keyboard
tap detail-more
tap menu-move
tap Errands
# (The menu goes back to its first page; the message is in the window behind it.)
see menu-delete
for _ in $(seq 1 5); do
  look
  grep -q 'resource-id="more-menu"' "$OUT/ui.xml" || break
  # (Back would close a keyboard that came back, and hide what this looks for.)
  keyboard_now && break
  adb shell input keyevent KEYCODE_BACK
  sleep 1
done
if keyboard_up 5; then
  shot 03c-keyboard-back
  echo "the keyboard closed on the card came back after its menu" >&2
  exit 1
fi
see "Moved to Errands"
shot 03c-moved-keyboard-closed
tap undo-toast-undo
undone=
for _ in $(seq 1 30); do
  "${cli[@]}" ls Errands 2>/dev/null | grep -qF "Moved with the keyboard closed" || { undone=1 && break; }
  sleep 2
done
[ -n "$undone" ] || { echo "Undo didn't take the move back" >&2; exit 1; }
cli_sees "Moved with the keyboard closed"
id=$("${cli[@]}" ls --json | python3 -c 'import json, sys
print(next(t["id"] for t in json.load(sys.stdin) if t["title"] == "Moved with the keyboard closed"))')
"${cli[@]}" show "$id" | grep -qF "Two stamps" || { echo "the notes aren't what was typed:" >&2; "${cli[@]}" show "$id" >&2; exit 1; }
adb shell settings delete secure accessibility_interactive_ui_timeout_ms
# (The card closed with the Undo: the task it showed is gone from Errands.)
see new-task

# 3. Another device's change reaches the app's next cold start; each start is timed from the
# process's start to the last opened list painted (MainActivity's EnsydoStart line).
"${cli[@]}" add "Second from the CLI"
times=()
for i in $(seq 1 "$runs"); do
  adb shell am force-stop "$PKG"
  # Not cleared (finish() reads every crash of the run): this start's line is its process's.
  adb shell am start -W -n "$PKG/.MainActivity" > "$OUT/am-start-$i.txt"
  pid=$(adb shell pidof "$PKG" | tr -d '\r')
  [ -n "$pid" ] || { echo "start $i: the app isn't running" >&2; exit 1; }
  ms=
  for _ in $(seq 1 60); do
    ms=$(adb logcat -d --pid="$pid" -s EnsydoStart:I | sed -n 's/.*listPainted \([0-9]*\) ms.*/\1/p' | head -1)
    [ -n "$ms" ] && break
    sleep 0.5
  done
  [ -n "$ms" ] || { echo "start $i: the list never painted" >&2; exit 1; }
  times+=("$ms")
  echo "cold start $i: $ms ms"
done
see "Second from the CLI" 60
shot 04-cold-start-synced

# 4. While the app stays open, another device's change arrives by itself (the sync poll: its
# first poll comes 15–45 s after a sync, the next ones later).
"${cli[@]}" add "Third from the CLI"
see "Third from the CLI" 150
shot 05-polled

# 5. A reminder fires with the app's process gone, and its Done writes without opening the app
# (9XB7nBy1). The CLI added its task in step 2; now that the app has it, the app goes to the
# background and its process is killed (not force-stopped, which would cancel its alarms, as no
# user does). When the steps before took so long that its time is near or past, it would fire with
# the app still open: then a new one. The first is done by then, and gone from the shade, where two
# reminders would be a group, folded and without their buttons.
see "$reminder" 150
if [ "$(phone_time)" -gt $((due_s - 20)) ]; then
  echo "the reminder's time came before its step: another one"
  first=$reminder
  "${cli[@]}" done "$("${cli[@]}" ls --json | python3 -c 'import json, sys
print(next(t["id"] for t in json.load(sys.stdin) if t["title"] == sys.argv[1]))' "$first")"
  reminder="Another reminder from the CLI"
  remind_soon "$reminder" 300
  see "$reminder" 150
  for _ in $(seq 1 30); do
    reminder_shown "$first" || break
    sleep 1
  done
  if reminder_shown "$first"; then
    echo "the reminder stayed after its task was done on another device" >&2
    exit 1
  fi
fi
kill_app
[ "$(phone_time)" -lt "$due_s" ] || { echo "the reminder's time came before the app's process was gone" >&2; exit 1; }
fired=
for _ in $(seq 1 120); do
  reminder_shown "$reminder" && fired=1 && break
  sleep 3
done
[ -n "$fired" ] || { echo "the reminder never showed" >&2; exit 1; }
adb shell cmd statusbar expand-notifications
sleep 2
shot 06-reminder
done_at=
for _ in $(seq 1 10); do
  dump > "$OUT/ui.xml"
  done_at=$(python3 "$SMOKE/uibelow.py" "$OUT/ui.xml" "$reminder" Done)
  [ -n "$done_at" ] && break
  sleep 1
done
[ -n "$done_at" ] || { echo "no Done under the reminder" >&2; cp "$OUT/ui.xml" "$OUT/ui-missing.xml"; exit 1; }
# shellcheck disable=SC2086 # "x y"
adb shell input tap $done_at
adb shell cmd statusbar collapse
cli_sees "$reminder" --done
if reminder_shown "$reminder"; then
  echo "the reminder's notification stayed after Done" >&2
  exit 1
fi

# 5b. Files on a card (attachments.sh): a voice memo and an .mp3 play with their waveforms, a picture
# another app copied pastes into the card and a comment, and a card of 30 photos scrolls, measured.
# (SMOKE_PART=core leaves it to runs of its own.)
if [ "$part" != core ]; then attachments all; fi

# 5c. The background sync, on for everyone (sN06fpU9): with the app's process gone, its job syncs
# another device's change into the store and sets the reminder that came with it; with the app
# open, the job leaves the sync to the app's own core (no second core: no second sync or alarm).
# @feature:reminders.push-choice
sync_job_is 1
kill_app
phone_now=$(adb shell date +%s | tr -d '\r')
# 20 minutes on: still ahead once the job's run has moved the clock on 16.
due_s=$(((phone_now + 1200) / 60 * 60))
due=$(TZ=${zone:-UTC} date -d "@$due_s" '+%Y-%m-%d %H:%M')
TZ=${zone:-UTC} "${cli[@]}" add "Synced in the background" --start "$due" --remind 0
out=$(sync_job_run)
[ "$out" = Synced ] || { echo "the background sync with the app closed ended: $out, not Synced" >&2; exit 1; }
# The alarm it set fires once its time has come; nothing else brought the reminder to the phone.
clock_to $((due_s + 20))
fired=
for _ in $(seq 1 40); do
  adb shell dumpsys notification --noredact | grep -qF "android.title=String (Synced in the background)" &&
    fired=1 && break
  sleep 3
done
[ -n "$fired" ] || { echo "the reminder the background sync brought never showed" >&2; exit 1; }
# And the task is in the store: the app opened without a network shows it.
adb shell cmd connectivity airplane-mode enable
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
see "Synced in the background" 60
# Opening the app leaves the reminder nobody saw on the screen (YQCq19dX): the start works the
# alarms out a moment later, so it's looked at for a while.
for _ in $(seq 1 10); do
  reminder_shown "Synced in the background" || { echo "the reminder went as the app opened" >&2; exit 1; }
  sleep 1
done
shot 06b-background-synced
adb shell cmd connectivity airplane-mode disable
network_back
out=$(sync_job_run)
[ "$out" = Live ] || { echo "the background sync with the app open ended: $out, not Live (the app's core syncs)" >&2; exit 1; }

# 6. Log out from the account sheet (Browse's head), which asks first: the start screen comes back. Just after its
# cold start the app may still hold changes the server hasn't got: then "Log out anyway?" asks,
# and Log out there goes on. The reminder's Done left the app's process gone: open it first.
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
tap nav-browse
tap account-open
shot 07-account
tap logout
shot 07-logout-ask
tap logout-ask-confirm
for _ in $(seq 1 30); do
  dump > "$OUT/ui.xml"
  grep -q 'resource-id="start-login"' "$OUT/ui.xml" && break
  if grep -q 'resource-id="logout-confirm"' "$OUT/ui.xml"; then
    echo "the log-out found changes the server hasn't got: logging out anyway" >&2
    shot 07-logout-anyway
    tap logout-confirm
  fi
  sleep 1
done
grep -q 'resource-id="start-login"' "$OUT/ui.xml" || { echo "no start screen after logging out" >&2; cp "$OUT/ui.xml" "$OUT/ui-missing.xml"; exit 1; }
shot 08-logged-out
# @feature:reminders.push-choice
# Logged out, nothing to sync: the background sync's job is gone (a new sign-in sets it again).
sync_job_is 0

# @feature:account.sign-up
# A second account, made in the app: the server's methods, then (this server mails no code) the
# sign-up itself, and its recovery key shown once.
open_sign_in
fill signin-server "$app_server"
# The switch asks the server typed, so it comes second, and the keyboard covers it (m6z6i52m).
hide_keyboard
tap signin-mode
new_email="smoke-new-$(date +%s)-$RANDOM@example.test"
fill signin-email "$new_email"
fill signin-password "$password" secret
for _ in $(seq 1 60); do
  dump > "$OUT/ui.xml"
  grep -q 'resource-id="rk-key"' "$OUT/ui.xml" && break
  if grep -q 'resource-id="signup-code"' "$OUT/ui.xml"; then
    echo "the server asked for an emailed code: the smoke's server mails none" >&2
    exit 1
  fi
  if grep -q 'resource-id="signin-error"' "$OUT/ui.xml"; then
    echo "sign-up failed: $(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" signin-error text)" >&2
    exit 1
  fi
  # Until the server's methods are in, the button waits; a tap while signing up does nothing.
  grep -q 'resource-id="signup-submit"' "$OUT/ui.xml" && tap signup-submit
  sleep 2
done
grep -q 'resource-id="rk-key"' "$OUT/ui.xml" || { echo "no recovery key after signing up" >&2; cp "$OUT/ui.xml" "$OUT/ui-missing.xml"; exit 1; }
# Typed in again, as it stood there (in lines of some groups each). It's in no log.
new_key=$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" rk-key text | tr '\n' '-')
new_key=${new_key%-}
[ "${#new_key}" -gt 20 ] || { echo "no recovery key to read" >&2; exit 1; }
tap rk-next
fill rk-confirm "$new_key"
tap rk-save
for _ in $(seq 1 30); do
  dump > "$OUT/ui.xml"
  grep -qE 'resource-id="rk-(key|confirm)"' "$OUT/ui.xml" || break
  sleep 1
done
grep -qE 'resource-id="rk-(key|confirm)"' "$OUT/ui.xml" && { echo "the recovery key didn't close" >&2; exit 1; }
shot 09-signed-up
sync_job_is 1

sorted=$(printf '%s\n' "${times[@]}" | sort -n)
median=$(echo "$sorted" | sed -n "$(((runs + 1) / 2))p")
{
  echo "Cold start to the last opened list painted (goal ≤ 1000 ms; CI emulator, software GPU):"
  echo "median ${median} ms over ${runs} starts: ${times[*]}"
} | tee "$OUT/cold-start.txt"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### Native app: cold start to the last list painted"
    echo
    echo "**${median} ms** median over ${runs} cold starts (${times[*]} ms); goal ≤ 1000 ms."
    echo "Emulator on a shared runner with a software GPU: a trend, not a phone's number."
  } >> "$GITHUB_STEP_SUMMARY"
fi
# A big step backwards fails, not a slow machine: that makes some starts slower, or all of them by
# half (the fastest of five was 1.9 to 4.1 s in green runs), so only the fastest counts, against a
# wide limit. Smaller steps show in inspect/start.sh, which times two builds side by side.
fastest=$(echo "$sorted" | head -1)
limit=${SMOKE_START_LIMIT_MS:-7000}
[ "$fastest" -le "$limit" ] || { echo "the fastest of ${runs} cold starts took ${fastest} ms, over the limit of ${limit} ms" >&2; exit 1; }
echo "smoke: passed"
