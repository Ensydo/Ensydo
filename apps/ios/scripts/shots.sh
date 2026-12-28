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
# open_app <arguments of Launch, Ensydo/EnsydoApp.swift>
open_app() {
  xcrun simctl launch --terminate-running-process "$sim" com.ensydo.ios "$@" >/dev/null
  sleep 5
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
  xcrun simctl ui "$sim" appearance light
}
xcrun simctl ui "$sim" appearance light
xcrun simctl ui "$sim" content_size accessibility-large
xcrun simctl ui "$sim" content_size large
xcrun simctl terminate "$sim" com.ensydo.ios || true

# The UI tests, each with its video, <name>.mp4: `<name> <test>`.
tests="after-the-update testAfterTheUpdate
sharing-to-it testSharingToIt
calendar-dragging testCalendarDragging
calendar-layers testCalendarLayers"

recorder=
stop_recording() {
  [ -n "$recorder" ] || return 0
  # recordVideo writes the file's end on Ctrl-C only.
  kill -INT "$recorder" || true
  wait "$recorder" || true
  recorder=
}
# Reads xcodebuild's lines and starts and stops a video as each test does.
record_each() {
  local line test name
  while IFS= read -r line; do
    case $line in
    *"Test Case "*" started."*)
      stop_recording
      test=${line#*TourTests }
      test=${test%%]*}
      name=$(awk -v test="$test" '$2 == test { print $1 }' <<<"$tests")
      xcrun simctl io "$sim" recordVideo --codec h264 --force "$out/$name.mp4" </dev/null 2>/dev/null &
      recorder=$!
      ;;
    *"Test Case "*" passed ("* | *"Test Case "*" failed ("*)
      echo "$line"
      stop_recording
      ;;
    esac
  done
  stop_recording
}
# The app as it was before the App Group, with something kept in it; then the new one over it.
(
  git -C ../.. fetch -q --depth 1 origin cloud/K5EMCfye-cal-drag
  git -C ../.. worktree add -q --detach /tmp/before FETCH_HEAD
  git -C /tmp/before log --oneline -1 | tee "$out/before.txt"
  mkdir -p /tmp/before/apps/ios/EnsydoKit/Sources/EnsydoCore
  cp -R EnsydoKit/Frameworks /tmp/before/apps/ios/EnsydoKit/
  cp EnsydoKit/Sources/EnsydoCore/ensydo_core_uniffi.swift /tmp/before/apps/ios/EnsydoKit/Sources/EnsydoCore/
  cd /tmp/before/apps/ios
  scripts/build.sh | tail -3
  xcrun simctl uninstall "$sim" com.ensydo.ios || true
  xcodebuild test-without-building -project Ensydo.xcodeproj -scheme Ensydo -derivedDataPath build/dd \
    -destination "id=$sim" -parallel-testing-enabled NO -collect-test-diagnostics never \
    -only-testing:EnsydoUITests/TourTests/testLocalProfileSurvivesARestart 2>&1 | tee "$out/before.log" | grep "Test Case"
)
for app in /tmp/before/apps/ios/build/dd "$PWD/build/dd"; do
  a=$app/Build/Products/Debug-iphonesimulator/Ensydo.app
  echo "== $a"
  /usr/libexec/PlistBuddy -c "Print :keychainGroup" "$a/Info.plist" || true
  codesign -d --entitlements - "$a" 2>&1 || true
  otool -X -s __TEXT __entitlements "$a/Ensydo" | xxd -r | head -c 0 || true
  strings - "$a/Ensydo" | grep -A25 "application-identifier" | head -40 || true
  ls "$a/PlugIns" || true
done >"$out/entitlements.txt" 2>&1
only=()
while read -r _ test; do only+=(-only-testing:"EnsydoUITests/TourTests/$test"); done <<<"$tests"
# All in one xcodebuild: starting it takes about 20 s, as long as many a test.
if ! xcodebuild test-without-building -project Ensydo.xcodeproj -scheme Ensydo \
  -derivedDataPath build/dd -destination "id=$sim" -parallel-testing-enabled NO -collect-test-diagnostics never \
  "${only[@]}" -resultBundlePath "$out/tests.xcresult" 2>&1 | tee "$out/tests.log" | record_each; then
  status=1
  grep -E "error:|failed" "$out/tests.log" | sort -u | head -40 || true
fi
# A test that never ran would pass unseen.
while read -r _ test; do
  if ! grep -q "TourTests $test\]' passed" "$out/tests.log"; then
    echo "$test didn't pass" >&2
    status=1
  fi
done <<<"$tests"
# Why it crashed, if it did.
find ~/Library/Logs/DiagnosticReports -name 'Ensydo*.ips' -exec cp {} "$out/" \; 2>/dev/null || true
ls -l "$out"
exit "$status"
