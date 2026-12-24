#!/usr/bin/env bash
# Runs the built app in the booted simulator and records it (K5EMCfye): screenshots of each screen
# in light and dark, and an MP4 of the UI tests (EnsydoUITests), into <out>. Needs build.sh first.
#
#   apps/ios/scripts/shots.sh <out>
set -euo pipefail
out=${1:?usage: shots.sh <out>}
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
# shot <name> <arguments of Launch, Ensydo/EnsydoApp.swift>
shot() {
  local name=$1
  shift
  xcrun simctl launch --terminate-running-process "$sim" com.ensydo.ios "$@" >/dev/null
  sleep 5
  xcrun simctl io "$sim" screenshot "$out/$name.png" 2>/dev/null
  # A crash would leave a picture of the home screen.
  # Read to its end first: grep -q would close the pipe on it, which pipefail takes for a failure.
  local running
  running=$(xcrun simctl spawn "$sim" launchctl list)
  if [[ $running != *com.ensydo.ios* ]]; then
    echo "the app isn't running for $name" >&2
    status=1
  fi
}
for look in light dark; do
  xcrun simctl ui "$sim" appearance "$look"
  shot "welcome-$look" -fresh YES
  shot "signin-$look" -fresh YES -signin YES
  shot "today-$look" -demo YES
  shot "upcoming-$look" -demo YES -tab upcoming
  shot "card-$look" -demo YES -card "Order internet for the new flat"
  shot "lists-$look" -demo YES -tab lists
  shot "list-$look" -demo YES -list "Moving to the new flat"
  shot "list-new-$look" -demo YES -tab lists -newlist YES
  shot "routines-$look" -demo YES -routines YES -tab routines
  shot "routines-today-$look" -demo YES -routines YES
  shot "routine-new-$look" -demo YES -tab routines -newroutine YES
  shot "routine-$look" -demo YES -routines YES -routine Stretch
  shot "routine-amount-$look" -demo YES -routines YES -routine Read
done
xcrun simctl ui "$sim" appearance light
xcrun simctl ui "$sim" content_size accessibility-large
shot today-large-text -demo YES
xcrun simctl ui "$sim" content_size large
shot today-german -demo YES -AppleLanguages "(de)" -AppleLocale de_DE
shot card-german -demo YES -card "Order internet for the new flat" -AppleLanguages "(de)" -AppleLocale de_DE
shot routine-german -demo YES -routines YES -routine Stretch -AppleLanguages "(de)" -AppleLocale de_DE
xcrun simctl terminate "$sim" com.ensydo.ios || true

# record <name> <test>: one UI test with its video.
record() {
  xcrun simctl io "$sim" recordVideo --codec h264 --force "$out/$1.mp4" 2>/dev/null &
  local recorder=$!
  if ! xcodebuild test-without-building -project Ensydo.xcodeproj -scheme Ensydo \
    -derivedDataPath build/dd -destination "id=$sim" -parallel-testing-enabled NO -collect-test-diagnostics never \
    -only-testing:"EnsydoUITests/TourTests/$2" -resultBundlePath "$out/$1.xcresult" \
    >"$out/$1.log" 2>&1; then
    status=1
    grep -E "error:|failed" "$out/$1.log" | sort -u | head -20 || true
  fi
  # recordVideo writes the file's end on Ctrl-C only.
  kill -INT "$recorder" || true
  wait "$recorder" || true
}
record tour testTour
record restart testLocalProfileSurvivesARestart
record reminder testReminder
record routines testRoutines
record routine-new testNewRoutine
record list-new testNewList
record dragging testDragging
record selecting testSelecting
record history testHistory
# Why it crashed, if it did.
find ~/Library/Logs/DiagnosticReports -name 'Ensydo*.ips' -exec cp {} "$out/" \; 2>/dev/null || true
ls -l "$out"
exit "$status"
