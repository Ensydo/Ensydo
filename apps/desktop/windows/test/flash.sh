#!/bin/bash
# The window in Wine doesn't flash white when it's restored in the dark theme (aFmHElwN):
#   ./flash.sh [<dist dir>]   (default ../../dist: `pnpm --filter @ensydo/desktop build` first)
# Electron for Windows (its zip from electron-builder's cache, the Docker volume ensydo-electron that
# build.sh fills) runs the built app unpacked; flash-main.mjs minimizes and restores the window and
# grabs the screen right after. Red when a restored window is light while the page is dark.
# Only the restore: in Wine a window that grows shows X11's white in the new part whatever the
# app sets, so that case needs a real Windows.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
desktop=$(cd "$here/../.." && pwd)
root=$(git -C "$here" rev-parse --show-toplevel)
dist=$(realpath "${1:-$desktop/dist}")
out=$desktop/windows/out/flash
version=$(node -p "require('$desktop/node_modules/electron/package.json').version")
rm -rf "$out" && mkdir -p "$out"
docker build -q -t ensydo-windows-test "$here" > /dev/null
docker run --rm -v "$root:$root" -v "$dist:$dist:ro" -v ensydo-electron:/electron:ro ensydo-windows-test bash -c "
  set -e
  export WINEPREFIX=/root/wp WINEDEBUG=-all DISPLAY=:99
  Xvfb :99 -screen 0 1280x800x24 > /dev/null 2>&1 &
  WINEDLLOVERRIDES='mscoree,mshtml=' wineboot -i > /dev/null 2>&1 || true
  wineserver -w || true
  zip=\$(ls /electron/*/electron-v$version-win32-x64.zip | sed -n 1p)
  mkdir -p /tmp/electron /tmp/app /tmp/data && cd /tmp/electron && unzip -q \"\$zip\"
  cp '$here/flash-main.mjs' /tmp/app/ && echo '{\"name\":\"ensydo\",\"main\":\"flash-main.mjs\"}' > /tmp/app/package.json
  cd /tmp && FLASH_DIST='Z:$dist' FLASH_OUT='Z:$out' ENSYDO_DESKTOP_USER_DATA='Z:\\tmp\\data' \
    timeout 300 wine /tmp/electron/electron.exe --disable-gpu 'Z:\\tmp\\app' > '$out/app.log' 2>&1 || true
"
cat "$out/result.txt"
# The page in the dark theme is dark; a restored window as bright as a light page flashed.
awk '/^page/ { page = $2 } /^restored/ { n++; if ($2 > page + 60) bad++ } /^error/ { err = 1 }
  END { if (err || !page || n < 4 || page > 80) { print "FAIL no result"; exit 1 }
        if (bad) { print "FAIL " bad " of " n " restores flashed light"; exit 1 }
        print "PASSED: " n " restores, none light" }' "$out/result.txt"
