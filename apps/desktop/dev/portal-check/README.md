# The quick-add shortcut on GNOME and KDE (Wayland)

`./run.sh gnome` and `./run.sh kde` start a headless Wayland session in a container (Debian 13:
GNOME 48 with mutter, KDE Plasma 6.3 with KWin, each with xdg-desktop-portal and its backend), run
the built app in it (`pnpm --filter @ensydo/desktop build` first) and check:

- the GlobalShortcuts portal is there and the app takes it (`INFO … "shortcut":"portal"`);
- **KDE:** the app's shortcut is bound to Alt+Shift+A in kglobalacceld (`keys:`, Qt key
  `167772225` = Alt+Shift+A) and pressing it (kglobalaccel's `invokeShortcut`, the way KWin calls
  it) opens the quick-add window, and the task typed there lands in the Inbox (`SAVED`);
- **GNOME:** the app opens a GlobalShortcuts session, and the quick-add command (what Settings
  shows for GNOME before 48) opens the window and saves the task.

It needs the box's Docker (bind mounts only under `/workspace`). Results: both green.

What it can't show, and why:

- **GNOME drops the bind** ("Discarded shortcut bind request from application with an invalid
  app_id"), and KDE files it under `token_…` instead of the app: outside a Flatpak the portal has
  no app ID for a host app (Electron doesn't use the host Registry). In the Flatpak the sandbox
  gives the ID, and both bind it (`flatpak/test`). GNOME asks the user in a dialog before binding,
  which a headless shell can't answer.
- **Nothing paints:** the headless compositors have no GPU, so no frames, no screenshots, no
  clicks that wait for them. The window's look, focus stealing on a real key press (GNOME may
  only flash "Ensydo is ready") and the tray need a real session.
- `gnome-session.sh` and `kde-session.sh` start the sessions; `flatpak/test` uses them too.
- GNOME Shell wants logind: `login1.py` stands in for it on the container's system bus.
