#!/usr/bin/env bash
# Runs the built app in the booted simulator and records it (K5EMCfye): screenshots of each screen
# in light and dark, and an MP4 of each UI test (EnsydoUITests), into <out>. Needs build.sh first.
#
#   apps/ios/scripts/shots.sh <out> [pictures|tests|tests-1|tests-2|tests-3|tests-4|tests-5]
#
# tests-1 to tests-5 are each a fifth of the tests, for five machines.
set -euo pipefail
out=${1:?usage: shots.sh <out> [pictures|tests|tests-1|tests-2|tests-3|tests-4|tests-5]}
part=${2:-all}
case $part in
all | pictures | tests | tests-[1-5]) ;;
*)
  echo "no part \"$part\": pictures, tests or tests-1 to tests-5" >&2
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
# longer than most.
tests="tour testTour
restart testLocalProfileSurvivesARestart 150
reminder testReminder 130
page-loading testAPageStillLoading 60
paste-picture testPasteAPicture
new-task-files testFilesOnANewTask 60
edit-picture testEditPicture 110
picture-restart testPictureSurvivesARestart 100
drawing testDrawing 130
saved-filter testSavedFilter 70
formatted-notes testFormattedNotes 70
composed-notes testComposedNotes 70
routines testRoutines 75
add-to-calendar testAddToCalendar
calendar-pinch testCalendarPinch
calendar-rings testRoutineRings
plan-mode testPlanMode 70
detail-actions testDetailActions 90
routine-new testNewRoutine
routine-move testMoveRoutine
routine-share testShareRoutine
routine-category testRoutineCategory
list-new testNewList
dragging testDragging 145
selecting testSelecting 60
finding testFindingAndJumping 80
commands testCommands 60
searching-again testSearchingAgain 50
history testHistory 155
menu-held testMenuWhileThePageChanges
menu-moved testMenuWhileTheRowsMove 150
settings-search testSettingsSearch
settings-search-early testSettingsSearchFromTheStart
areas testAreas 130
reminders testRemindersPage 100
length testLengthAndOwnReminder
import testGoogleTakeout
backup-folder testBackupFolderAndRestore 350
appearance testAppearance
access testAccessibleSettings 450
feedback testFeedback
licenses testLicenses
notification testSettingsNotification
help testTourFromHelp
guide testGuide 75
arranging testArrangingLists
arranging-far testArrangingScrollsAlong
board testBoard 350
today-board testTodayAsABoard
calendars testCalendarAndUpdates
calendar-dragging testCalendarDragging 70
calendar-layers testCalendarLayers 75
routine-layers testRoutineLayers 80
comments testComments 70
sharing-to-it testSharingToIt 120
tile testTileByTheApp
words-in-files testWordsInFiles 90
favourites testFavourites
holding testHoldingATask 60
holding-add testHoldingAdd 170
dragging-add testDraggingThePlus 110
dragging-add-routine testDraggingThePlusAmongRoutines 150
template testListFromATemplate 110
notes testNotes
notebook testNotebook 60
upcoming-calendar testUpcomingAsCalendar 60
tip testTipFromHelp
crash testCrashReport
own-news testOwnNews 90
swiped-undo testSwipedUndo 60
title testTitleMoves 110
upcoming-stays testUpcomingStays"
# The longest first, each to the part that has least to do so far: a new test joins one by itself.
fifth() {
  sort -k3,3nr -k2,2 <<<"$tests" | awk -v fifth="$1" '
    { to = 1; for (i = 2; i <= 5; i++) if (took[i] < took[to]) to = i
      took[to] += $3 ? $3 : 40; if (to == fifth) print }'
}
case $part in
tests-[1-5]) tests=$(fifth "${part#tests-}") ;;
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
# to it breaks, iOS takes the focus from the field; druid lifts a row, drops it and gives up on an app
# that doesn't answer. Listened to from the start: asking afterwards takes minutes, under the next test.
# And when a finger goes away without being lifted: a test's finger is a device of its own, and once in a
# while backboardd loses that device first. The app then gets a cancelled touch, and rightly does nothing.
listener=
listen() {
  xcrun simctl spawn "$sim" log stream --level debug --style compact --predicate 'process == "druid" OR
    (process == "Ensydo" AND eventMessage CONTAINS[c] "keyboard") OR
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
# Reads xcodebuild's lines and starts and stops a video as each test does.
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
        /tmp/ensydo-still.json
      # Emptied here, not by the job: it would still hold the last one's words for a moment.
      : >"$recorder_says"
      xcrun simctl io "$sim" recordVideo --codec h264 --force "$out/$name.mp4" </dev/null 2>"$recorder_says" &
      recorder=$!
      ;;
    *"Test Case "*" passed ("* | *"Test Case "*" failed ("*)
      echo "$line"
      case $line in
      *" failed ("*)
        python3 scripts/touches.py "$name" || true
        python3 scripts/focus.py "$name" || true
        python3 scripts/redraws.py "$name" || true
        python3 scripts/still.py "$name" || true
        cp /tmp/ensydo-touches.json "$out/$name-touches.json" 2>/dev/null || true
        cp /tmp/ensydo-redraws.json "$out/$name-redraws.json" 2>/dev/null || true
        cp /tmp/ensydo-still.json "$out/$name-still.json" 2>/dev/null || true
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
# TRIAL, never to land. Fixed beforehand: three ways, taking turns, on each Mac. now: as today. mute:
# as today, the app's stderr to nowhere. quiet: as today, the simulator's push service (apsd) paused,
# which without a device's identity reconnects some 30 times a second.
# tests-1, the keyboard: 4 blocks of 4 launches for each way. What a way takes away is the cause if with
# it no keyboard is lost, nothing stands still over 1 s as the new task opens, and "now" shows either.
# Else open. tests-2 and tests-3, lost fingers: 4 blocks of 330 s of taps for each way, both Macs added
# up. A way is the repair if it has no doubled screen and no lost finger and "now" has at least five
# for as many taps. Else open.
rm -f "$out/trial.log"
hark() {
  local level=()
  if [ "$1" = debug ]; then level=(--level debug); fi
  xcrun simctl spawn "$sim" log stream ${level[@]+"${level[@]}"} --style compact --predicate 'process == "druid" OR
    (process == "Ensydo" AND eventMessage CONTAINS[c] "keyboard") OR
    ((process == "Ensydo" OR process == "SpringBoard") AND
      (category CONTAINS[c] "drag" OR subsystem CONTAINS[c] "drag")) OR
    (process == "backboardd" AND (eventMessage CONTAINS "digitizer did disappear" OR
      eventMessage CONTAINS "canceling paths contacts" OR eventMessage CONTAINS "unknown digitizer" OR
      eventMessage CONTAINS "previous touch down"))' \
    </dev/null >"$out/says-$2.txt" 2>&1 &
  listener=$!
}
# The simulator's own push service, asked of the simulator itself, never the Mac's.
pusher() { xcrun simctl spawn "$sim" launchctl list </dev/null | awk '$3 ~ /apsd$/ && $1 ~ /^[0-9]+$/ { print $1 }' || true; }
busy() { # <way> <block> <when>: the time the loudest have had of the processor, and the load
  echo " | LOAD $1 $2 $3 $(date +%T) $(sysctl -n vm.loadavg)"
  ps -Ao time=,comm= | awk '{ t = $1; $1 = ""; n = split(t, a, ":"); x = 0; for (i = 1; i <= n; i++) x = x * 60 + a[i]
      m = split($0, b, "/"); s[b[m]] += x } END { for (k in s) print s[k], k }' | sort -rn | head -14 |
    sed "s/^/ | CPU $1 $2 $3 /"
}
case $part in
tests-1) trial=testTrialMirror ;;
*) trial=testTrialTaps ;;
esac
echo " | APSD $(pusher | tr '\n' ' ')"
ps -Ao pid=,comm= | grep apsd | sed 's/^/ | APSD all /' || true
ways=(now mute quiet)
for block in 0 1 2 3; do
  for turn in 0 1 2; do
    way=${ways[$(((turn + block) % 3))]}
    listener=
    hark debug "$way-$block"
    mute=NO
    if [ "$way" = mute ]; then mute=YES; fi
    if [ "$way" = quiet ]; then
      for p in $(pusher); do kill -STOP "$p"; done
      for p in $(pusher); do echo " | APSD quiet $p $(ps -o state= -p "$p")"; done
    fi
    sleep 5
    busy "$way" "$block" from
    TEST_RUNNER_WAY=$way TEST_RUNNER_MUTE=$mute TEST_RUNNER_TIMES=4 \
      xcodebuild test-without-building -xctestrun "$(scripts/products.sh tests)" \
      -derivedDataPath build/dd -destination "id=$sim" -parallel-testing-enabled NO -collect-test-diagnostics never \
      -only-testing:"EnsydoUITests/TourTests/$trial" 2>&1 | tee -a "$out/trial.log" |
      grep " | \|error:\|Test Case.*\(passed\|failed\)" || true
    busy "$way" "$block" to
    if [ "$way" = quiet ]; then
      for p in $(pusher); do kill -CONT "$p"; done
    fi
    if [ -n "$listener" ]; then
      kill "$listener" || true
      wait "$listener" 2>/dev/null || true
      for what in signalKeyboardChanged keyboardArbiterClientHandle "handleKeyboardChange: resignFirstResponder" \
        "canceling paths contacts:.* touching;" "digitizer did" \
        "unknown digitizer" "previous touch down" druid; do
        echo " | HEARD $way $block: $what $(grep -c "$what" "$out/says-$way-$block.txt" || true)"
      done
      # What everything said around each doubled screen and each lost finger, in the simulator and on
      # the Mac: read afterwards, so it slows nothing down.
      python3 scripts/trial.py "$out/says-$way-$block.txt" "$out/trial.log" "$way" "$block" >"$out/screens.txt" || true
      grep "^ | " "$out/screens.txt" || true
      { grep "^at " "$out/screens.txt" || true; } | head -3 | while read -r _ day at sender; do
        echo " | DOUBLED OR LOST $way $block $at $sender"
        python3 - "$day $at" <<'PY' >"$out/around.txt"
import datetime, sys
at = datetime.datetime.strptime(sys.argv[1], "%Y-%m-%d %H:%M:%S.%f")
for s in (-3, 2):
    print((at + datetime.timedelta(seconds=s)).strftime("%Y-%m-%d %H:%M:%S"))
PY
        from=$(sed -n 1p "$out/around.txt")
        to=$(sed -n 2p "$out/around.txt")
        name="$way-$block-${at:0:2}${at:3:2}${at:6:2}${at:9:3}"
        xcrun simctl spawn "$sim" log show --style compact --info --debug --start "$from" --end "$to" \
          </dev/null 2>/dev/null | gzip >"$out/around-$name.txt.gz" || true
        log show --style compact --info --debug --start "$from" --end "$to" --predicate \
          'process CONTAINS "Simulator" OR process CONTAINS "testmanagerd" OR process == "xcodebuild"' \
          </dev/null 2>/dev/null | gzip >"$out/around-$name-mac.txt.gz" || true
      done || true
      gzip -f "$out/says-$way-$block.txt"
    fi
  done
done
exit 0
if [ "$part" != pictures ]; then
  only=()
  while read -r _ test _; do only+=(-only-testing:"EnsydoUITests/TourTests/$test"); done <<<"$tests"
  drags=$(scripts/drag-service.sh)
  listen
  # All in one xcodebuild: starting it takes about 20 s, as long as many a test.
  if ! xcodebuild test-without-building -xctestrun "$(scripts/products.sh tests)" \
    -derivedDataPath build/dd -destination "id=$sim" -parallel-testing-enabled NO -collect-test-diagnostics never \
    "${only[@]}" -resultBundlePath "$out/tests.xcresult" 2>&1 | tee "$out/tests.log" | record_each; then
    status=1
    grep -E "error:|failed" "$out/tests.log" | sort -u | head -40 || true
  fi
  # A test that never ran would pass unseen.
  while read -r _ test _; do
    if ! grep -q "TourTests $test\]' passed" "$out/tests.log"; then
      echo "$test didn't pass" >&2
      status=1
    fi
  done <<<"$tests"
  heard
  echo "iOS's drag service: process $drags before the tests, $(scripts/drag-service.sh running) after them"
fi
# Why it crashed, if it did.
find ~/Library/Logs/DiagnosticReports -name 'Ensydo*.ips' -exec cp {} "$out/" \; 2>/dev/null || true
ls -l "$out"
exit "$status"
