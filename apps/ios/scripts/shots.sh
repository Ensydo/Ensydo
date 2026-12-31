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
  both lost-key -fresh YES -lost YES
  both signin -fresh YES -signin YES
  both signin-other-server -fresh YES -signin otherserver
  both signin-ways -fresh YES -signin ways -passkeys YES -server https://tasks.example.com
  both signin-server -fresh YES -signin server
  both signup -fresh YES -signin signup
  both signin-mailed -fresh YES -signin mailed
  both signin-code -fresh YES -signin code
  both signin-backup-code -fresh YES -signin backupcode
  both signin-forgot -fresh YES -signin forgot
  both signin-sent -fresh YES -signin sent
  both reset-key -fresh YES -signin resetkey
  both reset-key-passkey -fresh YES -signin resetkey -passkeys YES
  both reset-start-over -fresh YES -signin startover
  both reset-password -fresh YES -signin resetpassword
  both reset-revoked -demo YES -revoked YES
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
  # It is said only once the start is over.
  SETTLE=10 both crash-offer -demo YES -crash YES -tab inbox
  SETTLE=10 both crash-report -demo YES -crash sheet -tab inbox
  both get-started -demo YES -steps YES -tab inbox
  both settings -demo YES -tab lists -settings all
  both search-commands -demo YES -tab search -search "go to"
  both settings-search -demo YES -tab lists -settings all -settingssearch time
  for page in account profile appearance notifications general calendars tags templates import todoist help about licenses; do
    both "settings-$page" -demo YES -tab lists -settings "$page"
  done
  both settings-ai -demo YES -asks YES -tab lists -settings ai
  for state in absent reading failed; do
    both "settings-meaning-$state" -demo YES -tab lists -settings ai -meaning "$state"
  done
  both settings-google -demo YES -tab lists -settings google -importfile "$PWD/EnsydoUITests/takeout.zip"
  both settings-pasted -demo YES -tab lists -settings pasted -importtext $'# Packing\n\n## Clothes\n- Rain jacket !high\n- Hiking boots tomorrow\n  - Fresh laces\n\n## Papers\n- [x] Passport\n- Train tickets friday 9am #travel'
  both settings-data -demo YES -tab lists -settings data
  both settings-data-lost -demo YES -lost YES -tab lists -settings data
  both settings-privacy -demo YES -tab lists -settings privacy
  both settings-privacy-passkeys -demo YES -tab lists -settings privacy -passkeys sample
  both settings-feedback -demo YES -tab lists -settings yourfeedback
  both ask -demo YES -asks YES -asking YES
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
  shot welcome-large-text -fresh YES
  shot signin-large-text -fresh YES -signin otherserver
  shot signin-ways-large-text -fresh YES -signin ways -passkeys YES -server https://tasks.example.com
  shot signin-code-large-text -fresh YES -signin code
  shot today-large-text -demo YES
  shot list-large-text -demo YES -list "Moving to the new flat"
  shot upcoming-large-text -demo YES -tab upcoming
  shot plan-large-text -demo YES -tab upcoming -upcoming day -planmode YES
  shot week-large-text -demo YES -tab upcoming -upcoming week
  shot lists-large-text -demo YES -tab lists
  shot notifications-large-text -demo YES -tab lists -settings notifications
  shot recovery-key-large-text -demo YES -recoverykey YES
  shot usage-offer-large-text -demo YES -usageoffer YES -tab inbox
  shot settings-ai-large-text -demo YES -asks YES -tab lists -settings ai
  shot settings-meaning-large-text -demo YES -tab lists -settings ai -meaning absent
  shot ask-large-text -demo YES -asks YES -asking YES
  SETTLE=10 shot crash-offer-large-text -demo YES -crash YES -tab inbox
  SETTLE=10 shot crash-report-large-text -demo YES -crash sheet -tab inbox
  xcrun simctl ui "$sim" content_size large
  shot welcome-german -fresh YES -AppleLanguages "(de)" -AppleLocale de_DE
  shot signin-german -fresh YES -signin YES -AppleLanguages "(de)" -AppleLocale de_DE
  shot signin-ways-german -fresh YES -signin ways -passkeys YES -server https://tasks.example.com -AppleLanguages "(de)" -AppleLocale de_DE
  shot signup-german -fresh YES -signin signup -AppleLanguages "(de)" -AppleLocale de_DE
  shot reset-key-german -fresh YES -signin resetkey -AppleLanguages "(de)" -AppleLocale de_DE
  shot reset-start-over-german -fresh YES -signin startover -AppleLanguages "(de)" -AppleLocale de_DE
  shot recovery-key-german -demo YES -recoverykey YES -AppleLanguages "(de)" -AppleLocale de_DE
  shot today-german -demo YES -AppleLanguages "(de)" -AppleLocale de_DE
  shot card-german -demo YES -card "Order internet for the new flat" -AppleLanguages "(de)" -AppleLocale de_DE
  shot settings-ai-german -demo YES -asks YES -tab lists -settings ai -AppleLanguages "(de)" -AppleLocale de_DE
  shot settings-meaning-german -demo YES -tab lists -settings ai -meaning reading -AppleLanguages "(de)" -AppleLocale de_DE
  shot ask-german -demo YES -asks YES -asking YES -AppleLanguages "(de)" -AppleLocale de_DE
  shot routine-german -demo YES -routines YES -routine Stretch -AppleLanguages "(de)" -AppleLocale de_DE
  xcrun simctl terminate "$sim" com.ensydo.ios || true
fi

# The UI tests, each with its video, <name>.mp4: `<name> <test>`, and the seconds of one that takes
# longer than most.
tests="tour testTour 110
restart testLocalProfileSurvivesARestart 380
reminder testReminder 150
page-loading testAPageStillLoading
paste-picture testPasteAPicture
new-task-files testFilesOnANewTask 60
edit-picture testEditPicture 110
picture-restart testPictureSurvivesARestart 60
drawing testDrawing 90
saved-filter testSavedFilter 70
formatted-notes testFormattedNotes 70
composed-notes testComposedNotes 70
routines testRoutines 70
add-to-calendar testAddToCalendar
calendar-pinch testCalendarPinch
calendar-rings testRoutineRings 30
plan-mode testPlanMode 70
detail-actions testDetailActions 90
routine-new testNewRoutine
routine-move testMoveRoutine
routine-share testShareRoutine
routine-category testRoutineCategory
list-new testNewList 50
dragging testDragging 80
selecting testSelecting 60
finding testFindingAndJumping 80
commands testCommands 80
searching-again testSearchingAgain
history testHistory 140
settings-search testSettingsSearch
settings-search-early testSettingsSearchFromTheStart 20
areas testAreas 130
reminders testRemindersPage 80
length testLengthAndOwnReminder
import testGoogleTakeout 20
backup-folder testBackupFolderAndRestore 430
appearance testAppearance
access testAccessibleSettings 450
feedback testFeedback
licenses testLicenses 20
notification testSettingsNotification 20
help testTourFromHelp 20
guide testGuide 60
arranging testArrangingLists
arranging-far testArrangingScrollsAlong
board testBoard 320
today-board testTodayAsABoard
calendars testCalendarAndUpdates
calendar-dragging testCalendarDragging 70
calendar-layers testCalendarLayers 50
routine-layers testRoutineLayers 60
comments testComments 70
sharing-to-it testSharingToIt 120
tile testTileByTheApp
words-in-files testWordsInFiles 70
favourites testFavourites
holding testHoldingATask 410
holding-add testHoldingAdd 170
dragging-add testDraggingThePlus 100
template testListFromATemplate 60
notes testNotes 20
notebook testNotebook 60
upcoming-calendar testUpcomingAsCalendar 60
tip testTipFromHelp
crash testCrashReport
crash-switches testCrashReportSwitches
own-news testOwnNews 70
ask testAsk 215
ask-steps testSuggestSteps 100
meaning testMeaning 60
title testTitleMoves 110
upcoming-stays testUpcomingStays 20"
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
      # Emptied here, not by the job: it would still hold the last one's words for a moment.
      : >"$recorder_says"
      xcrun simctl io "$sim" recordVideo --codec h264 --force "$out/$name.mp4" </dev/null 2>"$recorder_says" &
      recorder=$!
      ;;
    *"Test Case "*" passed ("* | *"Test Case "*" failed ("*)
      echo "$line"
      stop_recording
      ;;
    # What went wrong, in the job's log too, at once: the videos may never get uploaded.
    *": error: "* | *" found:"* | *" | "*) echo "$line" ;;
    esac
  done
  stop_recording
}
if [ "$part" != pictures ]; then
  only=()
  while read -r _ test _; do only+=(-only-testing:"EnsydoUITests/TourTests/$test"); done <<<"$tests"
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
fi
# Why it crashed, if it did.
find ~/Library/Logs/DiagnosticReports -name 'Ensydo*.ips' -exec cp {} "$out/" \; 2>/dev/null || true
ls -l "$out"
exit "$status"
