#!/usr/bin/env bash
# The built app and its UI tests (build.sh), for a Mac that didn't build them: ios.yml builds once
# and its other jobs run that.
#
#   apps/ios/scripts/products.sh tests                  the .xctestrun file, which says how to run the tests
#   apps/ios/scripts/products.sh pack <file>            packs them; prints the pack's SHA-256
#   apps/ios/scripts/products.sh unpack <file> <sha>    puts them where build.sh would have
#
# As a tar: an artifact alone loses the executable bits.
set -euo pipefail
usage='usage: products.sh tests | pack <file> | unpack <file> <sha>'
mode=${1:?$usage}
file=${2:-}
[ "$mode" = tests ] || : "${file:?$usage}"
case $file in '' | /*) ;; *) file=$PWD/$file ;; esac
cd "$(dirname "$0")/.."
build=build/dd/Build

# The newest: an older Xcode's stays beside it.
tests() {
  local found
  found=$(find "$build/Products" -maxdepth 1 -name '*.xctestrun' -exec ls -t {} + 2>/dev/null | head -1 || true)
  [ -n "$found" ] || { echo "no .xctestrun in $build/Products: run build.sh first" >&2; exit 1; }
  echo "$found"
}
sum() { shasum -a 256 "$file" | cut -d ' ' -f 1; }

xcode() { xcodebuild -version 2>/dev/null | tr '\n' ' ' || true; }

case $mode in
tests) tests ;;
pack)
  tests >/dev/null
  xcode >"$build/Products/xcode"
  # Without what only the compiler reads.
  tar -czf "$file" --exclude '*.swiftmodule' --exclude '*.o' -C "$build" Products
  sum
  ;;
unpack)
  want=${3:?$usage}
  got=$(sum)
  [ "$got" = "$want" ] || { echo "$file isn't what was built: $got, not $want" >&2; exit 1; }
  rm -rf "$build/Products"
  mkdir -p "$build"
  tar -xzf "$file" -C "$build"
  tests
  app=$build/Products/Debug-iphonesimulator/Ensydo.app
  [ -x "$app/Ensydo" ] || { echo "no app that runs in $file" >&2; exit 1; }
  # GitHub's Macs don't all get a new Xcode on the same day.
  [ "$(cat "$build/Products/xcode")" = "$(xcode)" ] ||
    echo "::warning::built with $(cat "$build/Products/xcode"), run with $(xcode)" >&2
  ;;
*)
  echo "$usage" >&2
  exit 1
  ;;
esac
