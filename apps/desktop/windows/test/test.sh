#!/bin/bash
# The Windows installer in Wine, in a container: ./test.sh <old dir> <new dir>
# Each dir holds a build.sh output (ensydo-<v>-x64-setup.exe + latest.yml), both built with
# ENSYDO_DESKTOP_UPDATE_URL=http://127.0.0.1:8765/. The README says what it proves and what only a
# real Windows can.
set -euo pipefail
old=$(realpath "${1:?the old build dir}")
new=$(realpath "${2:?the new build dir}")
here=$(cd "$(dirname "$0")" && pwd)
desktop=$(cd "$here/../.." && pwd)
root=$(git -C "$here" rev-parse --show-toplevel)
docker build -q -t ensydo-windows-test "$here" > /dev/null
docker run --rm -v "$root:$root" -v "$old:$old:ro" -v "$new:$new:ro" -e DESKTOP="$desktop" -e OLD="$old" -e NEW="$new" -e HOLD \
  ensydo-windows-test bash "$here/inside.sh"
