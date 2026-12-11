#!/bin/bash
# The quick-add shortcut in a real Wayland session, in a container: ./run.sh gnome|kde
# (Debian 13: GNOME 48, KDE Plasma 6.3). Needs the built app (pnpm --filter @ensydo/desktop build).
# The README says what it proves and what it can't.
set -euo pipefail
de=${1:?gnome or kde}
here=$(cd "$(dirname "$0")" && pwd)
desktop=$(cd "$here/../.." && pwd)
root=$(git -C "$here" rev-parse --show-toplevel)
electron=$(cd "$desktop" && node -p "require('electron')")
docker build -q -t "ensydo-portal-$de" -f "$here/Dockerfile.$de" "$here" > /dev/null
docker run --rm -v "$root:$root" -e DESKTOP="$desktop" -e ELECTRON="$electron" \
  "ensydo-portal-$de" dbus-run-session -- bash "$here/$de.sh" 2>&1 |
  grep -E '^(GlobalShortcuts portal|INFO|TRIGGER|components|keys|invoke|QUICK|SAVED|probe exit)|^--- |xdp-kde-GlobalShortcuts: +(app_id|shortcuts)|app_id|global shortcuts session|Discarded' || true
