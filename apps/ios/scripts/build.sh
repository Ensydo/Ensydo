#!/usr/bin/env bash
# Builds the app and its UI tests for the simulator, signed to run on this Mac only (no account or
# team): the Keychain needs a signature. Needs core.sh sim first.
#
#   apps/ios/scripts/build.sh          ENSYDO_SIGNED_AGAIN=yes adds the app as another team's signing
#                                      leaves it (Products/SignedAgain, for ipad.sh)
#   apps/ios/scripts/build.sh device   the released app for a phone or tablet, build/Ensydo.ipa. Not
#                                      signed: who installs it signs it. Needs core.sh device first.
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1:-sim}
case $mode in
sim) . scripts/sim.sh ;;
device) ;;
*)
  echo "usage: build.sh [device]" >&2
  exit 1
  ;;
esac
mkdir -p build
# Every Lucide icon's shapes, the native Android app's copy (`pnpm icons:android`).
cp ../android/native/app/src/main/assets/lucide.json Ensydo/
node scripts/glyphs.ts
# The drawing editor's page: scripts/drawing.sh built it, here or in a job of its own.
page=build/drawing-page
[ -f "$page/index.html" ] || { echo "no drawing page in apps/ios/$page: run scripts/drawing.sh first" >&2; exit 1; }
rm -rf Ensydo/drawing
cp -R "$page" Ensydo/drawing
# Its packages' licenses, for the next.
rm Ensydo/drawing/license.json
node scripts/licenses.ts
# xcode <arguments>: xcodebuild, whose log is build/build.log.
xcode() {
  xcodebuild "$@" -project Ensydo.xcodeproj -scheme Ensydo -showBuildTimingSummary \
    COMPILER_INDEX_STORE_ENABLE=NO >>build/build.log 2>&1 || {
    grep -E "error:|warning: unre|BUILD|failed|Stack dump|While (evaluating|emitting|type-checking)" build/build.log | sort -u | head -80 || true
    tail -40 build/build.log
    exit 1
  }
}
: >build/build.log

if [ "$mode" = device ]; then
  rm -rf build/device build/Ensydo.ipa
  xcode archive -configuration Release -destination 'generic/platform=iOS' \
    -derivedDataPath build/dd-device -archivePath build/device/Ensydo.xcarchive CODE_SIGNING_ALLOWED=NO
  tail -15 build/build.log
  mkdir -p build/device/Payload
  mv build/device/Ensydo.xcarchive/Products/Applications/Ensydo.app build/device/Payload/
  app=build/device/Payload/Ensydo.app
  scripts/privacy.sh "$app"
  # A build for the simulator, or one with somebody's signature or profile in it, isn't for others.
  for binary in "$app/Ensydo" "$app/PlugIns/EnsydoShare.appex/EnsydoShare"; do
    [ "$(lipo -archs "$binary")" = arm64 ] || { echo "$binary isn't for arm64 alone" >&2; exit 1; }
    vtool -show-build "$binary" | grep -qx ' *platform IOS' || { echo "$binary isn't for iOS" >&2; exit 1; }
  done
  signed=$(find "$app" -name embedded.mobileprovision -o -name _CodeSignature)
  [ -z "$signed" ] || { echo "signed: $signed" >&2; exit 1; }
  echo "needs iOS $(plutil -extract MinimumOSVersion raw "$app/Info.plist")"
  ditto -c -k --norsrc --noextattr --keepParent build/device/Payload build/Ensydo.ipa
  ls -l build/Ensydo.ipa
  shasum -a 256 build/Ensydo.ipa
  exit
fi

build() {
  xcode build-for-testing -configuration Debug -destination "id=$sim" -derivedDataPath build/dd \
    CODE_SIGN_IDENTITY=- "$@"
}
build
grep -E "warning:" build/build.log | sort -u | head -40 || true
tail -15 build/build.log
scripts/privacy.sh

if [ "${ENSYDO_SIGNED_AGAIN:-no}" = yes ]; then
  products=build/dd/Build/Products
  app=$products/Debug-iphonesimulator/Ensydo.app
  rm -rf build/as-built "$products/SignedAgain"
  cp -R "$app" build/as-built
  # The simulator takes what an app may do from its binary, not its signature: it's linked again.
  build CODE_SIGN_ENTITLEMENTS=scripts/signed-again.entitlements
  mkdir "$products/SignedAgain"
  # The group it was built for is another team's then. Xcode lets it into the one of its own
  # identifier, as a real signature does.
  plutil -replace keychainGroup -string OTHERTEAM0.com.ensydo.ios "$app/Info.plist"
  codesign --force --sign - --preserve-metadata=identifier,entitlements,flags "$app"
  mv "$app" "$products/SignedAgain/"
  mv build/as-built "$app"
fi
