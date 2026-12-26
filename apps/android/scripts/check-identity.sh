#!/usr/bin/env bash
# The native app built as com.ensydo.app is the Capacitor app's update: nothing people or other
# apps see may still be the app beside it, com.ensydo.nativeapp "Ensydo Native" (docs/native-switch.md).
#
#   check-identity.sh <apk>
#
# Read from the built APK: its names in every language and its launcher entry's, every text in its
# resources, and the manifest's providers, permissions and links. (The Kotlin package stays
# com.ensydo.nativeapp, so components' class names and the app's own actions may say it.)
# An APK with the other ID must have the other name.
#
# Env: BUILD_TOOLS (a build-tools dir), else $ANDROID_HOME/build-tools/35.0.0, for aapt2.
set -euo pipefail

apk=${1:?usage: check-identity.sh <apk>}
aapt2="${BUILD_TOOLS:-${ANDROID_HOME:-}/build-tools/35.0.0}/aapt2"
bad=0
fail() {
  echo "$1" >&2
  bad=1
}

id=$("$aapt2" dump packagename "$apk")
case $id in
  com.ensydo.app) name=Ensydo ;;
  com.ensydo.nativeapp) name='Ensydo Native' ;;
  *) echo "$apk is $id" >&2; exit 1 ;;
esac

# An activity without a label of its own (an empty one here) has the application's.
badging=$("$aapt2" dump badging "$apk")
labels=$(sed -nE "s/^application-label(-[^:]*)?:'(.*)'$/\2/p; s/^application: .*label='([^']*)'.*/\1/p; s/^launchable-activity: .*label='([^']+)'.*/\1/p" <<< "$badging" | LC_ALL=C sort -u)
[ "$labels" = "$name" ] || fail "$id is called: ${labels//$'\n'/, } (not only $name)"

if [ "$id" = com.ensydo.app ]; then
  resources=$("$aapt2" dump resources "$apk")
  # Values are in quotes, a resource's own name (native_check…) isn't.
  texts=$(grep -iE '"[^"]*(ensydo native|native app|native android|nativeapp|test app|test-app)[^"]*"' <<< "$resources" || true)
  [ -z "$texts" ] || fail "texts of the app beside it:"$'\n'"$texts"
  manifest=$("$aapt2" dump xmltree --file AndroidManifest.xml "$apk")
  left=$(grep -E ':(authorities|scheme|host|permission|sharedUserId|process|taskAffinity)\(.*nativeapp' <<< "$manifest" || true)
  # What the app declares or asks for by name: <permission>, <uses-permission>, a shared <provider>.
  left+=$(awk '/E: /{e=$2} /:name\(/ && e ~ /permission/ && /nativeapp/' <<< "$manifest")
  [ -z "$left" ] || fail "the manifest still names com.ensydo.nativeapp:"$'\n'"$left"
fi
[ "$bad" = 0 ] || exit 1
echo "$apk: $id, $name"
