# shellcheck shell=bash
# A switching user's first day, for looking at rather than as a check (2ZeBZlAL; sourced by move.sh):
# the old app with a full account, German, dark, its own bar, a widget and reminders, updated, and then
# used as one does in the first minutes. Pictures of the old app are old-*.png. `day` goes on after a
# step that failed: day.txt says which.

# inspect.sh's steps, without its run.
INSPECT="$MOVE/../inspect"
eval "$(sed -n '/^shots=0/,/^finish()/p' "$INSPECT/inspect.sh" | sed '$d')"
day() {
  local run=step
  case $1 in icon_menu | touch) run= ;; esac
  if $run "$@" < /dev/null > "$OUT/step.log" 2>&1; then
    echo "ok      $*" | tee -a "$OUT/day.txt"
  else
    echo "FAILED  $*" | tee -a "$OUT/day.txt"
    shot "day-failed-$(grep -c ^FAILED "$OUT/day.txt")"
  fi
  sed 's/^/          /' "$OUT/step.log" | tail -8 | tee -a "$OUT/day.txt"
}
note() { echo "--      $(date +%T) $*" | tee -a "$OUT/day.txt"; }
# The notifications that are up: title and text, and the app's alarms.
notices() {
  device dumpsys notification --noredact > "$OUT/notices-$1.txt"
  device dumpsys alarm | grep -A 4 "$PKG" > "$OUT/alarms-$1.txt" || true
  note "notices $1: $(grep -E "NotificationRecord.*$PKG|android.title=|android.text=" "$OUT/notices-$1.txt" | tr -s ' ' | cut -c1-160 | tr '\n' '|')"
}
shade() { # its picture, open
  device cmd statusbar expand-notifications
  sleep 2
  day shot "$1"
}
in_min() { date -d "+$1 minutes" +%H:%M; }
until_time() { while [ "$(date +%H:%M)" \< "$1" ]; do sleep 3; done; sleep 12; }
follow() { # a link opened from another app, and its picture
  device am start -W -a android.intent.action.VIEW -d "https://app.ensydo.com$1" -p "$PKG" > "$OUT/step.log" 2>&1 || note "no such link: $1"
  if grep -q Error "$OUT/step.log"; then note "link $1: $(tail -2 "$OUT/step.log")"; fi
  sleep 3
  day shot "link-$2"
}
list_id() { "${cli[@]}" ls "$1" --json | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["listId"])'; }

case_firstday() {
  local lake web groceries launch soon later bill
  dpi=$(device wm density | tail -1 | grep -oE '[0-9]+')
  measure
  new_account
  seed > "$OUT/seed.log" 2>&1
  EXTRAS=1 SESSION=1 "${cli[@]/ensydo.mjs/seed.mjs}" "$host_server" "$email" 1 "$XDG_CONFIG_HOME/ensydo"
  "${cli[@]}" add "Task from the CLI"
  "${cli[@]}" add "Reisenotizen" --note --body "Fähre um **neun**, Zimmer mit Balkon."
  echo "Primer first, two coats." > "$OUT/paint.txt"
  launch=$("${cli[@]}" ls --json | python3 "$INSPECT/task-id.py" "Write the launch announcement")
  "${cli[@]}" attach "$launch" "$OUT/paint.txt"
  step account invited
  "${cli[@]}" accept "$("${cli[@]}" invites | grep -oE '[0-9A-Za-z]{8,}' | head -1)" ||
    note "the shared list wasn't accepted: $("${cli[@]}" invites)"
  web=$(list_id "Website relaunch")
  groceries=$(list_id "Groceries")
  lake=$(list_id "Summer at the lake" || true)

  fresh released
  device pm grant "$PKG" android.permission.POST_NOTIFICATIONS
  device appops set "$PKG" SCHEDULE_EXACT_ALARM allow || true
  old sign-in "$email"
  old set --online language=de theme=dark 'density="compact"' 'text-size="large"' \
    "bar-slots=[\"today\",\"calendar\",\"$web\",\"search\"]" \
    'calendar-phone-range="week"' 'habits-view-phone="month"' \
    "list-looks={\"$web\":{\"layout\":\"board\"},\"$groceries\":{\"showDone\":true,\"doneSection\":true}}" \
    'view-config={"today":{"group":"priority","sort":"title","dir":"asc"}}' dev-settings=false
  bill=$(in_min 5) soon=$(in_min 9) later=$(in_min 19)
  "${cli[@]}" add "Rings in the old app" --start "today $bill" --remind 0
  "${cli[@]}" add "Rings after the update" --start "today $soon" --remind 0
  "${cli[@]}" add "Tapped after the update" --start "today $soon" --remind 0
  "${cli[@]}" add "Done on the laptop" --start "today $soon" --remind 0
  "${cli[@]}" add "Rings later" --start "today $later" --remind 0
  "${cli[@]}" add "Rings later too" --start "today $later" --remind 0
  old look --online today=/today inbox=/ upcoming=/upcoming web="/l/$web" groceries="/l/$groceries" \
    lake="/l/$lake" calendar=/calendar routines=/routines settings=/settings task="/t/$launch" today2=/today
  notices old-scheduled
  # Its widget, as a user places it (the launcher asks for its name in the phone's language, English).
  day icon_menu "Widgets"
  day shot icon-menu
  day touch "Widgets"
  day touch "~Today"
  day shot widget-picker
  day touch "~Add"
  home
  day shot home-old
  day outside shortcuts && cp "$OUT/shortcuts.txt" "$OUT/shortcuts-old.txt"
  until_time "$bill"
  notices old-rang
  shade shade-old
  device cmd statusbar collapse

  note "the update, as the Play Store does it: nobody opens the app"
  # The old app's page answered itself (old-app.ts); the new one calls the server.
  network on
  device cmd statusbar collapse
  adb install --no-incremental -r "$OUT/apks/native.apk"
  sleep 5
  notices updated
  day shot home-updated
  logged "moved, unreadable 0" 120 || note "the move didn't run by itself"
  sleep 5
  notices moved
  day shot home-moved
  day outside widgets
  day outside shortcuts
  until_time "$soon"
  notices new-rang
  shade shade-new
  # One done on the other device leaves the shade by itself.
  "${cli[@]}" "done" "$("${cli[@]}" ls --json | python3 "$INSPECT/task-id.py" "Done on the laptop")"
  sleep 25
  day shot shade-done-elsewhere
  notices done-elsewhere
  # The bundle open: a row's Done, then a row itself.
  day tap "android:id/expand_button"
  sleep 2
  day shot shade-open
  day swipe "~Rings after the update" +0%,+12%
  sleep 2
  day shot shade-row-open
  day tap "~Erledigt"
  sleep 8
  "${cli[@]}" ls --done | grep -F "Rings" > /dev/null && note "Done on the notice reached the server"
  day shot shade-ticked
  device cmd statusbar collapse
  sleep 1
  shade shade-again
  day tap "~Tapped after the update"
  sleep 6
  day shot tapped-new-notice
  notices tapped
  device cmd statusbar collapse
  device input keyevent KEYCODE_HOME
  sleep 2

  day app start
  sleep 5
  day shot start
  no_sign_in || note "it asks to sign in"
  local n
  for n in 0 1 2; do
    day tap "nav-slot-$n"
    sleep 2
    day shot "slot-$n"
  done
  day tap nav-browse
  sleep 1
  day shot browse
  day swipe 50%,70% 50%,20%
  sleep 1
  day shot browse-lower
  # A link while Browse is open, and one over an open task: their pages are seen.
  day back
  sleep 1
  day tap nav-browse
  sleep 1
  follow /upcoming over-browse
  follow "/t/$launch" task-first
  follow /today over-task
  local place
  for place in "/today today" "/l/$web board" "/l/$groceries groceries" "/l/$lake shared" "/calendar calendar" "/routines routines" "/settings settings" "/t/$launch task"; do
    follow "${place% *}" "${place#* }"
  done
  day swipe 50%,75% 50%,25%
  sleep 1
  day shot task-lower
  day back
  day back
  sleep 1

  note "shared into the app, quick add, the panel"
  day outside share
  sleep 3
  day shot share
  day key ENTER
  sleep 3
  day outside new
  sleep 3
  day shot quick-add
  day type "Milch morgen"
  sleep 1
  day shot quick-add-typed
  day key ENTER
  sleep 3
  day app home
  sleep 2
  day shot home-later

  note "offline, a change here and one on the other device"
  day offline on
  sleep 3
  day app start
  sleep 2
  day outside new
  sleep 2
  day type "Made offline"
  day key ENTER
  sleep 3
  "${cli[@]}" add "From the laptop" --start today
  "${cli[@]}" "done" "$("${cli[@]}" ls --json | python3 "$INSPECT/task-id.py" "Call the dentist")"
  day app start
  day shot offline
  day offline on
  device cmd connectivity airplane-mode disable
  network on
  network_back
  cli_sees "Made offline" || note "what was made offline never arrived"
  day tap nav-slot-0
  sleep 10
  day shot back-online
  (as_guest && "${cli[@]}" add "Boat for Sunday" --list "Summer at the lake") || true
  sleep 20
  device am start -W -a android.intent.action.VIEW -d "https://app.ensydo.com/l/$lake" -p "$PKG" > /dev/null
  sleep 3
  day shot shared-later
  until_time "$later"
  notices later
  shade shade-later
  # Two at once: the bundle itself tapped.
  day tap "android:id/app_name_text"
  sleep 5
  day shot tapped-bundle
  notices tapped-bundle
  device cmd statusbar collapse

  note "a night's restart"
  "${cli[@]}" add "Rings after the restart" --start "today $(in_min 6)" --remind 0
  soon=$(in_min 6)
  sleep 25
  day outside reboot
  as_root
  network on
  day shot home-restarted
  until_time "$soon"
  notices restarted
  shade shade-restarted
}

# The same without an account: tasks on this phone only.
case_firstday_local() {
  device cmd statusbar collapse
  dpi=$(device wm density | tail -1 | grep -oE '[0-9]+')
  measure
  network off
  fresh released
  device pm grant "$PKG" android.permission.POST_NOTIFICATIONS
  old start-local
  old add "Only on this phone" "Second one"
  old set language=de theme=dark 'bar-slots=["inbox","today","calendar","habits"]'
  old look local-inbox=/ local-today=/today local-settings=/settings
  adb install --no-incremental -r "$OUT/apks/native.apk"
  logged "moved, unreadable 0" 120 || note "the move didn't run by itself"
  day app start
  sleep 5
  day shot local-start
  # The tour goes on where the old app's was: its hint takes the first tap.
  day tap guide-skip
  sleep 1
  day tap nav-slot-0
  sleep 2
  see "Only on this phone"
  local n
  for n in 0 1 2 3; do
    day tap "nav-slot-$n"
    sleep 2
    day shot "local-slot-$n"
  done
  day tap nav-browse
  sleep 1
  day shot local-browse
  day tap account-open
  sleep 2
  day shot local-account
  day swipe 50%,70% 50%,20%
  sleep 1
  day shot local-account-lower
}
