#!/usr/bin/env bash
# Runs the built app in the booted simulator and records it (K5EMCfye): screenshots of each screen
# in light and dark, and an MP4 of each UI test (EnsydoUITests), into <out>. Needs build.sh first.
#
#   apps/ios/scripts/shots.sh <out> [pictures|tests]
set -euo pipefail
out=${1:?usage: shots.sh <out> [pictures|tests]}
part=${2:-all}
case $part in
all | pictures | tests) ;;
*)
  echo "no part \"$part\": pictures or tests" >&2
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
  # A busy simulator turns later.
  for _ in 1 2 3 4 5 6; do
    cmp -s "$out/$name-light.png" "$out/$name-dark.png" || break
    sleep 2
    picture "$name-dark"
  done
  xcrun simctl ui "$sim" appearance light
}
xcrun simctl ui "$sim" appearance light
if [ "$part" != tests ]; then
xcrun simctl ui "$sim" appearance light
shot normal-notifications -demo YES -tab lists -settings notifications
shot normal-key -demo YES -recoverykey YES
shot normal-crash -demo YES -crash YES -tab inbox
shot normal-usage -demo YES -usageoffer YES -tab inbox
xcrun simctl ui "$sim" content_size accessibility-extra-large
for page in all account notifications tags templates import todoist help about licenses privacy; do
  shot "large-$page" -demo YES -tab lists -settings "$page"
done
shot large-key -demo YES -recoverykey YES
shot large-usage -demo YES -usageoffer YES -tab inbox
shot large-crash -demo YES -crash YES -tab inbox
shot large-report -demo YES -crash sheet -tab inbox
shot large-feedback -demo YES -tab lists -settings yourfeedback -feedback YES
shot large-guide -fresh YES -local YES -guide YES -tab inbox
shot large-syncing -demo YES -startsync YES
xcrun simctl ui "$sim" content_size large
fi

# The UI tests, each with its video, <name>.mp4: `<name> <test>`.
tests="backup-folder testBackupFolderAndRestore
access testAccessibleSettings"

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
if [ "$part" != pictures ]; then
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
fi
# Why it crashed, if it did.
find ~/Library/Logs/DiagnosticReports -name 'Ensydo*.ips' -exec cp {} "$out/" \; 2>/dev/null || true
ls -l "$out"
exit "$status"
