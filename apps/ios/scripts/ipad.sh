#!/usr/bin/env bash
# The built app on an iPad simulator (K5EMCfye), into <out>: pictures upright and on its side, in light
# and dark, its columns, and whether the app still works when somebody else signed it. Needs build.sh
# with ENSYDO_SIGNED_AGAIN=yes first.
#
#   ENSYDO_SIM="iPad Pro 11-inch" apps/ios/scripts/ipad.sh <out>
set -euo pipefail
out=${1:?usage: ipad.sh <out>}
mkdir -p "$out"
out=$(cd "$out" && pwd)
cd "$(dirname "$0")/.."
. scripts/sim.sh
products=build/dd/Build/Products
app=$products/Debug-iphonesimulator/Ensydo.app
xcrun simctl status_bar "$sim" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3
xcrun simctl spawn "$sim" defaults write com.apple.keyboard.preferences \
  DidShowContinuousPathIntroduction -bool true

status=0
# run <test> <name>: the test, on what's in $app; its log and result in <name>.
run() {
  # The test is no part of the simulator's app: it writes its pictures where it's told.
  TEST_RUNNER_PICTURES=$out xcodebuild test-without-building -xctestrun "$(scripts/products.sh tests)" \
    -derivedDataPath build/dd -destination "id=$sim" -parallel-testing-enabled NO \
    -collect-test-diagnostics never -only-testing:"EnsydoUITests/IpadTests/$1" \
    -resultBundlePath "$out/$2.xcresult" 2>&1 | tee "$out/$2.log" |
    grep -E "Test Case|: error: | found:" || true
  # A test that never ran would pass unseen.
  grep -q "IpadTests $1\]' passed" "$out/$2.log" || {
    echo "$1 didn't pass" >&2
    status=1
  }
}
run testPictures pictures
run testColumns columns
run testTypingBeside typing-beside
run testDrawingBeside drawing-beside
run testGuideBeside guide-beside
run testNarrowWindow narrow
run testWindowsButtons buttons

# Installed anew: its keys are another app's now.
xcrun simctl uninstall "$sim" com.ensydo.ios
mv "$app" "$products/as-built"
cp -R "$products/SignedAgain/Ensydo.app" "$app"
run testSignedAgain signed-again
# Not in the group it was built for, or this would show nothing.
xcrun simctl spawn "$sim" log show --last 30m --style compact \
  --predicate 'subsystem == "com.ensydo.ios" AND category == "keys"' >"$out/signed-again-keys.log" || true
group=$(sed -n 's/.*keys in \([^ ]*\).*/\1/p' "$out/signed-again-keys.log" | tail -1)
echo "signed again, its keys are in ${group:-no group}"
case $group in
OTHERTEAM0.* | *'*' | '')
  echo "that isn't the group of its own identifier" >&2
  status=1
  ;;
esac
rm -rf "$app"
mv "$products/as-built" "$app"

find ~/Library/Logs/DiagnosticReports -name 'Ensydo*.ips' -exec cp {} "$out/" \; 2>/dev/null || true
ls -l "$out"
exit "$status"
