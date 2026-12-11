#!/bin/bash
# A headless GNOME Wayland session with the portals, then the app in it.
source $DESKTOP/dev/portal-check/gnome-session.sh
TRIGGER='ENSYDO_DESKTOP_USER_DATA=/tmp/ud $ELECTRON --no-sandbox $DESKTOP/dist/main.cjs --quick-add' OUT=gnome timeout 120 node $DESKTOP/dev/portal-check/probe.mjs
echo "probe exit $?"
echo "--- portal log"; grep -v "^\s*$" /tmp/portal.log | grep -i -E "regist|app.id|app_id|shortcut|com.ensydo.app|bind|session" | head -30
