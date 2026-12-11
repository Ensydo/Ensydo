#!/bin/bash
# A headless KDE Plasma 6 Wayland session (KWin, kglobalacceld, the portals), then the app in it.
source $DESKTOP/dev/portal-check/kde-session.sh
TRIGGER=$DESKTOP/dev/portal-check/kde-trigger.sh OUT=kde timeout 120 node $DESKTOP/dev/portal-check/probe.mjs
echo "probe exit $?"
echo "--- portal log"; grep -i -E "regist|shortcut|bind|session" /tmp/portal.log | head -20
echo "--- portal backend"; cat /tmp/xdpk.log
