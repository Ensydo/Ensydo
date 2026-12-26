#!/usr/bin/env bash
# What release.yml's `android-sign` job may sign: it runs before the keys are there. The jobs that
# built the files run Gradle and pnpm install, so whatever else they left (another APK, the phone's
# name in the watch's files) must not get our signature.
#
#   check-unsigned.sh <stem> <phone dir> <watch dir> <out dir>
#
# - the phone's files are exactly <stem>-play.apk, -play.aab and -play-mapping.txt.gz;
# - the watch's are all three of <stem>-wear.apk, -wear.aab and -wear-mapping.txt.gz, or none;
# - every APK is com.ensydo.app, and the phone's has the Rust core in it: the native app.
# They're then copied into <out dir>; anything else fails.
#
# Env: BUILD_TOOLS (a build-tools dir), else $ANDROID_HOME/build-tools/35.0.0, for aapt2.
set -euo pipefail

usage='usage: check-unsigned.sh <stem> <phone dir> <watch dir> <out dir>'
stem=${1:?$usage} phone=${2:?$usage} watch=${3:?$usage} out=${4:?$usage}
aapt2="${BUILD_TOOLS:-${ANDROID_HOME:-}/build-tools/35.0.0}/aapt2"

fail() {
  echo "$1: not signing" >&2
  exit 1
}

# files <dir>: every entry in it, hidden ones and folders too, by name.
files() { [ ! -d "$1" ] || (cd "$1" && find . -mindepth 1 | sed 's|^\./||' | LC_ALL=C sort); }

# expected <kind>: the names of its three files.
expected() { printf '%s\n' "$stem-$1.apk" "$stem-$1.aab" "$stem-$1-mapping.txt.gz" | LC_ALL=C sort; }

got=$(files "$phone")
[ "$got" = "$(expected play)" ] || fail "the phone's files aren't the three expected ones (${got//$'\n'/, })"
got=$(files "$watch")
[ -z "$got" ] || [ "$got" = "$(expected wear)" ] || fail "the watch's files aren't the three expected ones (${got//$'\n'/, })"

apks=("$phone/$stem-play.apk")
[ -z "$got" ] || apks+=("$watch/$stem-wear.apk")
for f in "$phone"/* ${got:+"$watch"/*}; do
  [ -f "$f" ] && [ ! -L "$f" ] || fail "$f isn't a plain file"
done
for apk in "${apks[@]}"; do
  id=$("$aapt2" dump packagename "$apk")
  [ "$id" = com.ensydo.app ] || fail "$apk is $id, not com.ensydo.app"
done
# (Not `unzip | grep -q`: grep stops at the match, and pipefail then fails on unzip's SIGPIPE.)
grep -qx 'lib/arm64-v8a/libensydo_core_uniffi.so' <(unzip -Z1 "$phone/$stem-play.apk") || fail "$phone/$stem-play.apk isn't the native app"

mkdir -p "$out"
[ -z "$(files "$out")" ] || fail "$out isn't empty"
cp "$phone"/* ${got:+"$watch"/*} "$out/"
ls -l "$out"
