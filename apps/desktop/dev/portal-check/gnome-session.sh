#!/bin/bash
# A headless GNOME Wayland session with the portals (sourced by gnome.sh and the
# Flatpak test, apps/desktop/flatpak/test). With FLATPAK_TEST the app comes from its Flatpak,
# which exports its own .desktop file.
export XDG_RUNTIME_DIR=/tmp/rt; mkdir -p -m700 $XDG_RUNTIME_DIR
export XDG_CURRENT_DESKTOP=GNOME XDG_SESSION_TYPE=wayland HOME=/tmp/home; mkdir -p $HOME/.local/share/applications
# The portals know the app by its installed .desktop file.
[ -n "${FLATPAK_TEST:-}" ] || cp $DESKTOP/com.ensydo.app.desktop $HOME/.local/share/applications/
export XDG_DATA_DIRS=$HOME/.local/share/flatpak/exports/share:/usr/local/share:/usr/share
mkdir -p /tmp/.X11-unix; chmod 1777 /tmp/.X11-unix
cp $DESKTOP/dev/portal-check/login1.conf /etc/dbus-1/system.d/; rm -f /usr/share/dbus-1/system-services/org.freedesktop.login1.service
mkdir -p /run/dbus; dbus-daemon --system --fork 2>/dev/null
python3 $DESKTOP/dev/portal-check/login1.py &
sleep 1
gnome-shell --version
gnome-shell --headless --wayland --virtual-monitor 1280x800 > /tmp/shell.log 2>&1 &
for i in $(seq 60); do [ -S $XDG_RUNTIME_DIR/wayland-0 ] && break; sleep 0.5; done
export WAYLAND_DISPLAY=wayland-0
ls $XDG_RUNTIME_DIR
dbus-update-activation-environment XDG_DATA_DIRS WAYLAND_DISPLAY XDG_CURRENT_DESKTOP XDG_SESSION_TYPE XDG_RUNTIME_DIR HOME
/usr/libexec/xdg-desktop-portal --verbose > /tmp/portal.log 2>&1 &
sleep 3
echo -n "GlobalShortcuts portal: "; gdbus call --session --dest org.freedesktop.portal.Desktop --object-path /org/freedesktop/portal/desktop --method org.freedesktop.DBus.Properties.Get org.freedesktop.portal.GlobalShortcuts version
