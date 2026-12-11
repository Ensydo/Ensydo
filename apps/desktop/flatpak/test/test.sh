#!/bin/bash
# The Flatpak in a real Wayland session, in a container: ./test.sh gnome|kde <old.flatpak> <new.flatpak>
# (build.sh twice, e.g. versions 0.0.1 and 0.0.2). The README says what it proves.
# Installs the old bundle, starts it, adds a task through the quick-add shortcut, asks for a backup
# folder (the FileChooser portal), gives it one through the document portal (what a pick returns),
# updates to the new bundle and checks the task, the data folder and the folder after the restart.
set -euo pipefail
de=${1:?gnome or kde}
old=$(realpath "${2:?the old bundle}")
new=$(realpath "${3:?the new bundle}")
here=$(cd "$(dirname "$0")" && pwd)
desktop=$(cd "$here/../.." && pwd)
docker build -q -t "ensydo-portal-$de" -f "$desktop/dev/portal-check/Dockerfile.$de" "$desktop/dev/portal-check" > /dev/null
docker build -q -t "ensydo-flatpak-$de" --build-arg DE="$de" "$here" > /dev/null

# What the container needs goes in through tar on stdin, not a bind mount (like build.sh): CI's job
# containers talk to the host's Docker, whose paths aren't theirs (the nightly flatpak.yaml). The
# session scripts, this folder, the bundles, and Playwright for probe.mjs (its package folder from
# pnpm's store, links followed).
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/d/dev" "$stage/d/flatpak" "$stage/d/node_modules"
cp "$desktop/package.json" "$desktop/com.ensydo.app.desktop" "$stage/d/"
cp -r "$desktop/dev/portal-check" "$stage/d/dev/"
cp -r "$here" "$stage/d/flatpak/test"
cp "$old" "$stage/d/old.flatpak"
cp "$new" "$stage/d/new.flatpak"
pkg() { # <package> <from dir>: the package's folder as node finds it from there
  node -e "const { createRequire } = require('node:module'), { dirname } = require('node:path');
    console.log(dirname(createRequire(process.argv[2] + '/').resolve(process.argv[1] + '/package.json')))" "$1" "$2"
}
mkdir -p "$stage/d/node_modules/@playwright"
test_pkg=$(pkg @playwright/test "$desktop") pw_pkg=$(pkg playwright "$(pkg @playwright/test "$desktop")")
cp -rL "$test_pkg" "$stage/d/node_modules/@playwright/test"
cp -rL "$pw_pkg" "$stage/d/node_modules/playwright"
cp -rL "$(pkg playwright-core "$pw_pkg")" "$stage/d/node_modules/playwright-core"
rm -rf "$stage/d/node_modules/"*/node_modules "$stage/d/node_modules/@playwright/test/node_modules"

# The runtimes from build.sh's volume (installed there by its builds).
tar -C "$stage" -c d |
  docker run --rm -i --privileged -v ensydo-flatpak:/tmp/home/.local/share/flatpak \
    -e DESKTOP=/d -e DE="$de" -e OLD=/d/old.flatpak -e NEW=/d/new.flatpak -e FLATPAK_TEST=1 \
    "ensydo-flatpak-$de" bash -c 'tar --no-same-owner -x -C / && exec dbus-run-session -- bash /d/flatpak/test/inside.sh'
