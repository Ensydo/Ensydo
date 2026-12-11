#!/bin/sh
# The Flatpak's command. zypak gives Chromium's sandbox its Flatpak form (Electron2.BaseApp).
# Wayland only; the login token's key goes into the Secret Service (the manifest's finish-args).
exec zypak-wrapper /app/lib/ensydo/electron --ozone-platform=wayland --password-store=gnome-libsecret "$@"
