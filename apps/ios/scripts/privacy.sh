#!/usr/bin/env bash
# Is every API that Apple wants a reason for, and that the built app uses, in its privacy manifest?
# An extension is a bundle of its own, with its own manifest.
# App Store Connect refuses an upload that leaves one out. It goes by the names a binary asks the
# system for, so also those of the Rust core and SQLite. Needs build.sh first; `privacy.sh <app>`
# checks another build.
# https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api
set -euo pipefail
cd "$(dirname "$0")/.."
app=${1:-build/dd/Build/Products/Debug-iphonesimulator/Ensydo.app}
names=$(mktemp)
messages=$(mktemp)
trap 'rm -f "$names" "$messages"' EXIT

wrong=0
check() {
  local found
  found=$(grep -xE "$2" "$names" | sort -u | paste -sd ' ' - || true)
  echo "$1: ${found:-not used}"
  if [ -n "$found" ] && ! grep -q "NSPrivacyAccessedAPICategory$1<" <<<"$declared"; then
    echo "  is missing in $manifest" >&2
    wrong=1
  fi
}
# bundle <path> <at least so many names>: fewer, and the tools didn't read it.
bundle() {
  echo "== ${1##*/}"
  manifest=$1/PrivacyInfo.xcprivacy
  [ -f "$manifest" ] || { echo "no privacy manifest in $1" >&2; exit 1; }
  plutil -lint "$manifest"
  declared=$(plutil -convert xml1 -o - "$manifest")
  : >"$names"
  : >"$messages"
  local file
  while IFS= read -r file; do
    if file -b "$file" | grep -q Mach-O; then
      # What it takes from the system, and the Objective-C messages it sends.
      nm -u "$file" | awk '{print $NF}' | sed -E 's/^_//; s/\$(INODE64|UNIX2003|DARWIN_EXTSN)$//' >>"$names"
      otool -v -s __TEXT __objc_methname "$file" | awk '{print $NF}' >>"$messages"
    fi
  done < <(find "$1" -path "$1/PlugIns" -prune -o -type f -print)
  for list in "$names" "$messages"; do
    [ "$(wc -l <"$list")" -gt "$2" ] || { echo "found too few names in $1" >&2; exit 1; }
  done
  cat "$messages" >>"$names"
  check UserDefaults 'OBJC_CLASS_\$_NSUserDefaults'
  check FileTimestamp 'f?stat|lstat|fstatat|f?getattrlist|getattrlist(at|bulk)|NSFile(Creation|Modification)Date|NSURL(ContentModification|Creation)DateKey|fileModificationDate'
  check SystemBootTime 'mach_absolute_time|systemUptime'
  check DiskSpace 'f?statfs|f?statvfs|NSURLVolume(Available|Total)Capacity.*Key|NSFileSystem(Free)?Size'
  check ActiveKeyboards 'activeInputModes'
}
bundle "$app" 100
for extension in "$app"/PlugIns/*.appex; do
  # An extension of a few hundred lines asks for less.
  if [ -d "$extension" ]; then bundle "$extension" 5; fi
done
exit $wrong
