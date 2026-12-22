#!/usr/bin/env bash
# Runs the built app in the booted simulator and records it (K5EMCfye): screenshots in light and
# dark, and an MP4 of the tour (EnsydoUITests), into <out>. Needs build.sh first.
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
for look in light dark; do
  xcrun simctl ui "$sim" appearance "$look"
  xcrun simctl launch --terminate-running-process "$sim" com.ensydo.ios
  sleep 4
  xcrun simctl io "$sim" screenshot "$out/start-$look.png"
done
xcrun simctl ui "$sim" appearance light

xcrun simctl io "$sim" recordVideo --codec h264 --force "$out/tour.mp4" &
recorder=$!
status=0
xcodebuild test-without-building -project Ensydo.xcodeproj -scheme Ensydo -derivedDataPath build/dd \
  -destination "id=$sim" -parallel-testing-enabled NO -resultBundlePath "$out/tour.xcresult" \
  >"$out/tour.log" 2>&1 || status=$?
tail -30 "$out/tour.log"
# recordVideo writes the file's end on Ctrl-C only.
kill -INT "$recorder"
wait "$recorder" || true
ls -l "$out"
exit "$status"
