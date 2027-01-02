#!/usr/bin/env bash
# Runs the built app in the booted simulator and records it (K5EMCfye): screenshots of each screen
# in light and dark, and an MP4 of each UI test (EnsydoUITests), into <out>. Needs build.sh first.
#
#   apps/ios/scripts/shots.sh <out> [pictures|tests|tests-1|tests-2|tests-3|tests-4|tests-5|tests-6]
#
# tests-1 to tests-6 are each a sixth of the tests, for a machine each.
set -euo pipefail
out=${1:?usage: shots.sh <out> [pictures|tests|tests-1|tests-2|tests-3|tests-4|tests-5|tests-6]}
part=${2:-all}
case $part in
all | pictures | tests | tests-[1-6]) ;;
*)
  echo "no part \"$part\": pictures, tests or tests-1 to tests-6" >&2
  exit 1
  ;;
esac
mkdir -p "$out"
out=$(cd "$out" && pwd)
cd "$(dirname "$0")/.."
. scripts/sim.sh
products=build/dd/Build/Products/Debug-iphonesimulator

# The bar every screenshot shares: 9:41, full battery and signal.
xcrun simctl status_bar "$sim" override --time 9:41 --batteryState charged --batteryLevel 100 \
  --cellularBars 4 --wifiBars 3
xcrun simctl install "$sim" "$products/Ensydo.app"

# The keyboard's own introduction would cover it in the video.
xcrun simctl spawn "$sim" defaults write com.apple.keyboard.preferences \
  DidShowContinuousPathIntroduction -bool true

status=0
# picture <name>: the screen as it is now, with a check that it's still the app's.
picture() {
  xcrun simctl io "$sim" screenshot "$out/$1.png" 2>/dev/null
  # A crash would leave a picture of the home screen.
  # Read to its end first: grep -q would close the pipe on it, which pipefail takes for a failure.
  local running
  running=$(xcrun simctl spawn "$sim" launchctl list)
  if [[ $running != *com.ensydo.ios* ]]; then
    echo "the app isn't running for $1" >&2
    status=1
  fi
}
# open_app <arguments of Launch, Ensydo/EnsydoApp.swift>; SETTLE: the seconds until its picture
open_app() {
  xcrun simctl launch --terminate-running-process "$sim" com.ensydo.ios "$@" >/dev/null
  sleep "${SETTLE:-5}"
}
# shot <name> <arguments>: one picture.
shot() {
  local name=$1
  shift
  open_app "$@"
  picture "$name"
}
# both <name> <arguments>: in light, then the open app turned dark (a launch each took minutes).
both() {
  local name=$1
  shift
  open_app "$@"
  picture "$name-light"
  xcrun simctl ui "$sim" appearance dark
  sleep 2
  picture "$name-dark"
  # A busy simulator turns later.
  for _ in 1 2 3 4 5 6; do
    cmp -s "$out/$name-light.png" "$out/$name-dark.png" || break
    sleep 2
    picture "$name-dark"
  done
  xcrun simctl ui "$sim" appearance light
}
xcrun simctl ui "$sim" appearance light
if [ "$part" = all ] || [ "$part" = pictures ]; then
  # As somebody opens it for the first time: nothing of the tests is in it.
  shot first-start
  both welcome -fresh YES
  both login-ended -fresh YES -ended YES
  both signin -fresh YES -signin YES
  both signup -fresh YES -signin signup
  both signin-mailed -fresh YES -signin mailed
  both signin-code -fresh YES -signin code
  both signin-forgot -fresh YES -signin forgot
  both signin-unlock -fresh YES -signin unlock
  both signin-invitation -fresh YES -signin invitation
  both recovery-key -demo YES -recoverykey YES
  both start-syncing -demo YES -startsync YES
  both local-tasks -demo YES -localtasks YES
  both first-task -fresh YES -local YES -tab inbox
  both guide -fresh YES -local YES -guide YES -tab inbox
  both usage-offer -demo YES -usageoffer YES -tab inbox
  both sync-limit -demo YES -synclimit storage_full -tab inbox
  for plan in trial offer paused; do
    both "plan-$plan" -demo YES -plan "$plan" -tab lists -settings plan
    both "plan-$plan-notice" -demo YES -plan "$plan" -tab inbox
  done
  both crash-offer -demo YES -crash YES -tab inbox
  both crash-report -demo YES -crash sheet -tab inbox
  both get-started -demo YES -steps YES -tab inbox
  both settings -demo YES -tab lists -settings all
  both search-commands -demo YES -tab search -search "go to"
  both settings-search -demo YES -tab lists -settings all -settingssearch time
  for page in account profile appearance notifications general calendars tags templates import todoist help about licenses; do
    both "settings-$page" -demo YES -tab lists -settings "$page"
  done
  both settings-google -demo YES -tab lists -settings google -importfile "$PWD/EnsydoUITests/takeout.zip"
  both settings-pasted -demo YES -tab lists -settings pasted -importtext $'# Packing\n\n## Clothes\n- Rain jacket !high\n- Hiking boots tomorrow\n  - Fresh laces\n\n## Papers\n- [x] Passport\n- Train tickets friday 9am #travel'
  both settings-data -demo YES -tab lists -settings data
  both settings-privacy -demo YES -tab lists -settings privacy
  both settings-feedback -demo YES -tab lists -settings yourfeedback
  both feedback -demo YES -tab lists -settings yourfeedback -feedback YES
  both today -demo YES
  both upcoming -demo YES -tab upcoming
  both page-loading -demo YES -tab upcoming -slowpages 600
  both upcoming-days -demo YES -tab upcoming -upcoming days
  both plan-day -demo YES -tab upcoming -upcoming day -planmode YES
  both plan-week -demo YES -tab upcoming -upcoming week -planmode YES
  both upcoming-month -demo YES -tab upcoming -upcoming month
  both card -demo YES -card "Order internet for the new flat"
  python3 inspect/picture.py "$out/../fence.png" 0.05 && {
    both new-task -demo YES -add "Paint the fence saturday" -attach "$(cd "$out/.." && pwd)/fence.png"
    # Black in both looks.
    shot picture-crop -demo YES -add "Paint the fence" -attach "$(cd "$out/.." && pwd)/fence.png" -editpicture crop
    shot picture-draw -demo YES -add "Paint the fence" -attach "$(cd "$out/.." && pwd)/fence.png" -editpicture draw
    rm "$out/../fence.png"
  }
  # Its page takes the simulator that long.
  SETTLE=30 both drawing -demo YES -add "Build a shed" -attach "$PWD/inspect/shed.excalidraw" -editpicture draw
  both comments -demo YES -card "Order internet for the new flat" -comments YES
  both calendar -demo YES -tab calendar
  both calendar-layers -demo YES -tab calendar -layers YES
  both updates -demo YES -tab updates
  both lists -demo YES -tab lists
  both list -demo YES -list "Moving to the new flat"
  both list-new -demo YES -tab lists -newlist YES
  both filter-new -demo YES -tab lists -newfilter YES
  both routines -demo YES -routines YES -tab routines
  both routine-layers -demo YES -routines YES -tab routines -layers YES
  both routines-today -demo YES -routines YES
  both routine-new -demo YES -tab routines -newroutine YES
  both routine -demo YES -routines YES -routine Stretch
  both routine-share -demo YES -routines YES -routine Stretch -share YES
  both routine-amount -demo YES -routines YES -routine Read
  xcrun simctl ui "$sim" content_size accessibility-large
  shot today-large-text -demo YES
  shot list-large-text -demo YES -list "Moving to the new flat"
  shot upcoming-large-text -demo YES -tab upcoming
  shot plan-large-text -demo YES -tab upcoming -upcoming day -planmode YES
  shot week-large-text -demo YES -tab upcoming -upcoming week
  shot lists-large-text -demo YES -tab lists
  shot notifications-large-text -demo YES -tab lists -settings notifications
  shot recovery-key-large-text -demo YES -recoverykey YES
  shot usage-offer-large-text -demo YES -usageoffer YES -tab inbox
  shot crash-offer-large-text -demo YES -crash YES -tab inbox
  shot crash-report-large-text -demo YES -crash sheet -tab inbox
  xcrun simctl ui "$sim" content_size large
  shot today-german -demo YES -AppleLanguages "(de)" -AppleLocale de_DE
  shot card-german -demo YES -card "Order internet for the new flat" -AppleLanguages "(de)" -AppleLocale de_DE
  shot routine-german -demo YES -routines YES -routine Stretch -AppleLanguages "(de)" -AppleLocale de_DE
  xcrun simctl terminate "$sim" com.ensydo.ios || true
fi

# The UI tests, each with its video, <name>.mp4: `<name> <test>`, and the seconds of one that takes
# longer than most. `modifiers`: it presses Shift or Command. Once one launch of the app was sent either,
# every later launch in that simulator gets its keys without them, whatever presses them. So at most one
# such test to a part, whose simulator is a new one, and it launches the app once.
tests="tour testTour 125
restart testLocalProfileSurvivesARestart 390
reminder testReminder 155
today-widget testTodayWidget 205
list-widget testListWidget 160
page-loading testAPageStillLoading 60
paste-picture testPasteAPicture 55
new-task-files testFilesOnANewTask 55
edit-picture testEditPicture 125
picture-restart testPictureSurvivesARestart 90
drawing testDrawing 130
saved-filter testSavedFilter 80
formatted-notes testFormattedNotes 75 modifiers
composed-notes testComposedNotes 65
routines testRoutines 75
add-to-calendar testAddToCalendar 75
calendar-pinch testCalendarPinch 50
calendar-rings testRoutineRings
plan-mode testPlanMode 65
detail-actions testDetailActions 90
routine-new testNewRoutine
routine-move testMoveRoutine
routine-share testShareRoutine
routine-category testRoutineCategory
routine-filing testFilingRoutines 145
plus-demo testThePlusShowsItsDrag 65
links testLinks 60
keys testKeys 155 modifiers
diagram testDiagrams 55
list-new testNewList 50
dragging testDragging 140
dragging-parts testDraggingToAnotherPart 300
selecting testSelecting 65
finding testFindingAndJumping 90
commands testCommands 80
searching-again testSearchingAgain
history testHistory 140
menu-held testMenuWhileThePageChanges
menu-moved testMenuWhileTheRowsMove 160
pull-search testPullToSearch 75
control testNewTaskControl 55
settings-search testSettingsSearch
settings-search-early testSettingsSearchFromTheStart
areas testAreas 150
reminders testRemindersPage 80
length testLengthAndOwnReminder 55
import testGoogleTakeout
backup-folder testBackupFolderAndRestore 420
appearance testAppearance
access testAccessibleSettings 540
feedback testFeedback 55
feedback-shot testFeedbackTakesAScreenshot 60
licenses testLicenses
notification testSettingsNotification
help testTourFromHelp
guide testGuide 65
arranging testArrangingLists
arranging-far testArrangingScrollsAlong
board testBoard 345
today-board testTodayAsABoard
calendars testCalendarAndUpdates 50
calendar-dragging testCalendarDragging 70
calendar-layers testCalendarLayers 70
routine-layers testRoutineLayers 65
comments testComments 75
sharing-to-it testSharingToIt 140
tile testTileByTheApp
words-in-files testWordsInFiles 80
favourites testFavourites 50
holding testHoldingATask 50
holding-add testHoldingAdd 165
dragging-add testDraggingThePlus 100
dragging-add-routine testDraggingThePlusAmongRoutines 120
template testListFromATemplate 125
notes testNotes
notebook testNotebook 55
upcoming-calendar testUpcomingAsCalendar 65
long-days-title testLongDaysTitle
tip testTipFromHelp
crash testCrashReport
own-news testOwnNews 75
swiped-undo testSwipedUndo
title testTitleMoves 105
under-bar testRowUnderTheBar 55
row-edges testRowsAtTheEdges 95
upcoming-stays testUpcomingStays"
# The longest first, each to the part that has least to do so far: a new test joins one by itself. One
# with modifiers only to a part that has none yet.
sixth() {
  sort -k3,3nr -k2,2 <<<"$tests" | awk -v sixth="$1" '
    { to = 0
      for (i = 1; i <= 6; i++) if (!($4 && pressed[i]) && (!to || took[i] < took[to])) to = i
      if (!to) { print "more tests with modifiers than parts" > "/dev/stderr"; exit 1 }
      if ($4) pressed[to] = 1
      took[to] += $3 ? $3 : 40; if (to == sixth) print }'
}
case $part in
tests-1) tests="edit-picture testEditPicture 125
comments testComments 75
dragging testDragging 140" ;;
esac

recorder=
recorder_says=$(mktemp)
# until_so <command>: waits up to a minute for it to succeed.
until_so() {
  for _ in {1..120}; do
    "$@" 2>/dev/null && return
    sleep 0.5
  done
  return 1
}
recorder_ended() { ! kill -0 "$recorder"; }
recorder_ready() { grep -q "Recording started" "$recorder_says" || recorder_ended; }
stop_recording() {
  [ -n "$recorder" ] || return 0
  # recordVideo writes the file's end on Ctrl-C only, and bash starts what's in the background deaf
  # to it: one sent before the recording began is lost, and the wait for its end would never end.
  until_so recorder_ready || true
  kill -INT "$recorder" 2>/dev/null || true
  if ! until_so recorder_ended; then
    echo "the recorder didn't stop: this test's video is lost" >&2
    kill -KILL "$recorder" 2>/dev/null || true
  fi
  wait "$recorder" 2>/dev/null || true
  recorder=
}
# What iOS says all the while about the keyboard and about dragging, kept when the run is red, with the
# clock's times as in tests.log. The keyboard runs in a process of its own, and when the app's connection
# to it breaks, iOS takes the focus from the field: SpringBoard says it "timed out" when the app kept it
# waiting for 5 s. druid lifts a row, drops it and gives up on an app that doesn't answer. Listened to
# from the start: asking afterwards takes minutes, under the next test.
# And when a finger goes away without being lifted: a test's finger is a device of its own, and once in a
# while backboardd loses that device first. The app then gets a cancelled touch, and rightly does nothing.
listener=
listen() {
  xcrun simctl spawn "$sim" log stream --level debug --style compact --predicate 'process == "druid" OR
    (process == "Ensydo" AND eventMessage CONTAINS[c] "keyboard") OR
    (process == "SpringBoard" AND eventMessage CONTAINS "timed out with") OR
    ((process == "Ensydo" OR process == "SpringBoard") AND
      (category CONTAINS[c] "drag" OR subsystem CONTAINS[c] "drag")) OR
    (process == "backboardd" AND (eventMessage CONTAINS "digitizer did disappear" OR
      eventMessage CONTAINS "canceling paths contacts"))' \
    </dev/null >"$out/ios-says.txt" 2>&1 &
  listener=$!
}
heard() {
  kill "$listener" 2>/dev/null || true
  wait "$listener" 2>/dev/null || true
  python3 scripts/tally.py tell "$part" "$out/tally.txt" "$out/ios-says.txt" || status=1
  if [ "$status" != 0 ]; then
    # Not the log's own first line, which repeats what it was asked for.
    grep "backboardd\[.*canceling paths contacts.*touching" "$out/ios-says.txt" | cut -c1-23 |
      sed 's/^/ | touch: backboardd cancelled a finger that was down, UTC /' || true
    gzip -f "$out/ios-says.txt"
  else
    rm -f "$out/ios-says.txt"
  fi
}
# What the simulator did as a test failed. Its render server can lock itself up: the thread that draws
# waits for Metal, whose answer waits to free a glass backdrop. Every app then stands still, for good.
# Only named here: the test stays red.
stacks() {
  local name=$1 process pid
  for process in backboardd Ensydo; do
    # The simulator's: macOS has no backboardd of its own.
    pid=$(pgrep -x "$process" | head -1) || continue
    sample "$pid" 1 -mayDie -file "$out/$name-$process.txt" >/dev/null 2>&1 || true
  done
  if stalled "$out/$name-backboardd.txt"; then
    echo "$name: SIMULATOR STALLED: its render server is locked up (see $name-backboardd.txt)" |
      tee -a "$out/stalled.txt"
  fi
}
# Both waits, each in every single sample: one that only passes by is no lock-up.
stalled() {
  [ -f "$1" ] && awk '
    { gsub(/^[ +!:|]+/, "") }
    /^[0-9]+ Thread_/ { all = $1 }
    /waitUntilScheduled/ && $1 == all { draws = 1 }
    /BackdropState::~BackdropState/ && $1 == all { frees = 1 }
    END { exit !(draws && frees) }' "$1"
}
# Reads xcodebuild's lines and starts and stops a video as each test does. xcodebuild doesn't wait for
# it, so a test does, in its setUp: until its name is in this file, the last one's logs aren't kept yet.
ready=$(mktemp -d)/ready
record_each() {
  local line test name
  while IFS= read -r line; do
    case $line in
    # With -test-iterations, "started (Iteration 1 of 3).".
    *"Test Case "*" started"*)
      stop_recording
      test=${line#*TourTests }
      test=${test%%]*}
      name=$(awk -v test="$test" '$2 == test { print $1 }' <<<"$tests")
      # The last test's touches: this one may launch the app without the log.
      rm -f /tmp/ensydo-touches.json /tmp/ensydo-focus.json /tmp/ensydo-redraws.json \
        /tmp/ensydo-still.json /tmp/ensydo-free.json
      # Emptied here, not by the job: it would still hold the last one's words for a moment.
      : >"$recorder_says"
      xcrun simctl io "$sim" recordVideo --codec h264 --force "$out/$name.mp4" </dev/null 2>"$recorder_says" &
      recorder=$!
      printf %s "$test" >"$ready.new"
      mv "$ready.new" "$ready"
      ;;
    *"Test Case "*" passed ("* | *"Test Case "*" failed ("*)
      echo "$line"
      python3 scripts/tally.py note "$name" "$out/tally.txt" || true
      case $line in
      *" failed ("*)
        python3 scripts/touches.py "$name" || true
        python3 scripts/focus.py "$name" || true
        python3 scripts/redraws.py "$name" || true
        python3 scripts/still.py "$name" || true
        cp /tmp/ensydo-touches.json "$out/$name-touches.json" 2>/dev/null || true
        cp /tmp/ensydo-redraws.json "$out/$name-redraws.json" 2>/dev/null || true
        cp /tmp/ensydo-still.json "$out/$name-still.json" 2>/dev/null || true
        cp /tmp/ensydo-free.json "$out/$name-free.json" 2>/dev/null || true
        stacks "$name"
        ;;
      esac
      stop_recording
      ;;
    # What went wrong, in the job's log too, at once: the videos may never get uploaded.
    *": error: "* | *" found:"* | *" | "*) echo "$line" ;;
    esac
  done
  stop_recording
}
# TRIAL, never to land: is the system's log as whole without the copies?
only=()
while read -r _ test _; do only+=(-only-testing:"EnsydoUITests/TourTests/$test"); done <<<"$tests"
drags=$(scripts/drag-service.sh)
all=$out
for way in off on on off; do
  n=$((${n:-0} + 1))
  out=$all/$n-$way
  mkdir -p "$out"
  listen
  TEST_RUNNER_COPIED=$way TEST_RUNNER_READY="$ready" xcodebuild test-without-building \
    -xctestrun "$(scripts/products.sh tests)" \
    -derivedDataPath build/dd -destination "id=$sim" -parallel-testing-enabled NO -collect-test-diagnostics never \
    "${only[@]}" 2>&1 | tee "$out/tests.log" | record_each || true
  kill "$listener" || true
  wait "$listener" 2>/dev/null || true
  python3 scripts/tally.py tell "$part" "$out/tally.txt" "$out/ios-says.txt" && echo " | SAYS $n $way: tally green" || echo " | SAYS $n $way: tally red"
  python3 - "$n $way" "$out/ios-says.txt" <<'P'
import re, sys
from collections import Counter
seen = Counter()
for line in open(sys.argv[2], errors="replace"):
    m = re.match(r"\S+ \S+ (\S+) +(\w+)\[\S+ (?:\[([^\]:]*:[^\]]*)\])?", line)
    if m: seen[f"{m[2]} {m[1]} {m[3] or '-'}"] += 1
for what, count in sorted(seen.items()): print(f" | SAYS {sys.argv[1]}: {count} {what}")
P
  gzip -f "$out/ios-says.txt"
  rm -f "$out"/*.mp4
done
out=$all
# Why it crashed, if it did.
find ~/Library/Logs/DiagnosticReports -name 'Ensydo*.ips' -exec cp {} "$out/" \; 2>/dev/null || true
ls -l "$out"
exit "$status"
