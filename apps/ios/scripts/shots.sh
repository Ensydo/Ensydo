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

# shot <name> <arguments of Launch, Ensydo/EnsydoApp.swift>
shot() {
  local name=$1
  shift
  xcrun simctl launch --terminate-running-process "$sim" com.ensydo.ios "$@" >/dev/null
  sleep 5
  xcrun simctl io "$sim" screenshot "$out/$name.png" 2>/dev/null
}
for look in light dark; do
  xcrun simctl ui "$sim" appearance "$look"
  shot "welcome-$look" -fresh YES
  shot "today-$look" -demo YES
  shot "lists-$look" -demo YES -tab lists
  shot "list-$look" -demo YES -list "Moving to the new flat"
done
xcrun simctl ui "$sim" appearance light
xcrun simctl ui "$sim" content_size accessibility-large
shot today-large-text -demo YES
xcrun simctl ui "$sim" content_size large
xcrun simctl terminate "$sim" com.ensydo.ios || true

# test <name> <test>: one UI test with its video.
status=0
record() {
  xcrun simctl io "$sim" recordVideo --codec h264 --force "$out/$1.mp4" 2>/dev/null &
  local recorder=$!
  if ! xcodebuild test-without-building -project Ensydo.xcodeproj -scheme Ensydo \
    -derivedDataPath build/dd -destination "id=$sim" -parallel-testing-enabled NO \
    -only-testing:"EnsydoUITests/TourTests/$2" -resultBundlePath "$out/$1.xcresult" \
    >"$out/$1.log" 2>&1; then
    status=1
    grep -E "error:|failed" "$out/$1.log" | sort -u | head -20
  fi
  # recordVideo writes the file's end on Ctrl-C only.
  kill -INT "$recorder"
  wait "$recorder" || true
}
record tour testTour
record restart testLocalProfileSurvivesARestart
ls -l "$out"
exit "$status"
