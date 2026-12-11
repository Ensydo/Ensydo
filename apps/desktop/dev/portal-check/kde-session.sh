#!/bin/bash
# A headless KDE Plasma 6 Wayland session with the portals (sourced by kde.sh and the
# Flatpak test, apps/desktop/flatpak/test). With FLATPAK_TEST the app comes from its Flatpak,
# which exports its own .desktop file.
export XDG_RUNTIME_DIR=/tmp/rt; mkdir -p -m700 $XDG_RUNTIME_DIR
export XDG_CURRENT_DESKTOP=KDE XDG_SESSION_TYPE=wayland KDE_FULL_SESSION=true HOME=/tmp/home LANG=C.UTF-8
mkdir -p $HOME/.local/share/applications
[ -n "${FLATPAK_TEST:-}" ] || cp $DESKTOP/com.ensydo.app.desktop $HOME/.local/share/applications/
export XDG_DATA_DIRS=$HOME/.local/share/flatpak/exports/share:/usr/local/share:/usr/share
mkdir -p /run/dbus; dbus-daemon --system --fork 2>/dev/null
cp /usr/bin/kwin_wayland /tmp/kwin_wayland  # a copy has no file capabilities, which rootless Docker refuses
/tmp/kwin_wayland --virtual --no-lockscreen --socket wayland-0 --width 1280 --height 800 > /tmp/kwin.log 2>&1 &
for i in $(seq 60); do [ -S $XDG_RUNTIME_DIR/wayland-0 ] && break; sleep 0.5; done
export WAYLAND_DISPLAY=wayland-0 QT_QPA_PLATFORM=wayland
dbus-update-activation-environment XDG_DATA_DIRS WAYLAND_DISPLAY XDG_CURRENT_DESKTOP XDG_SESSION_TYPE XDG_RUNTIME_DIR HOME QT_QPA_PLATFORM KDE_FULL_SESSION
/usr/lib/x86_64-linux-gnu/libexec/kglobalacceld > /tmp/kga.log 2>&1 &
/usr/lib/x86_64-linux-gnu/libexec/xdg-desktop-portal-kde > /tmp/xdpk.log 2>&1 &
sleep 2
# KWin had the portal started before its KDE backend was up: a fresh one.
for p in $(pgrep -f '^/usr/libexec/xdg-desktop-portal$'); do kill $p; done; sleep 1
# And the document portal, started then without HOME and XDG_RUNTIME_DIR: it didn't find the
# Flatpak's instance (bwrapinfo.json), so the app's GetHostPaths calls failed. D-Bus starts it again.
for p in $(pgrep -f '^/usr/libexec/xdg-document-portal'); do kill $p; done; sleep 1
/usr/libexec/xdg-desktop-portal --verbose > /tmp/portal.log 2>&1 &
sleep 3
echo -n "GlobalShortcuts portal: "; gdbus call --session --dest org.freedesktop.portal.Desktop --object-path /org/freedesktop/portal/desktop --method org.freedesktop.DBus.Properties.Get org.freedesktop.portal.GlobalShortcuts version
