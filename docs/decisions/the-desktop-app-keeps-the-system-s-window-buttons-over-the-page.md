# The desktop app keeps the system's window buttons, over the page

The main window has no title bar of its own: the system's bar is hidden and only its window
buttons (minimize, maximize, close) stay, in a 40 px band over the page's top right, in the desk's
colour (Electron's `titleBarOverlay`, the web's Window Controls Overlay). The desktop shell's
sidebar head sits in the band beside them, the sheet starts under it, and the band moves the
window. Windows and Linux alike (X11, Wayland, the Flatpak); macOS, once built, would keep its
traffic lights the same way (`hiddenInset`). How: [architecture/desktop.md](../architecture/desktop.md),
"Title bar". Task: https://app.ensydo.com/t/pFNrQfIP (the options as a mockup there).

**Why:** the user picked this option ("A everywhere for now", 2026-11-30) over our own buttons in
the sheet (B) and GNOME-style round buttons (C). The system's own buttons keep what users of each
system expect for free: Snap layouts on maximize (Windows 11), the system menu, double-click to
maximize, accessibility, the desktop's button layout on Linux; our own would lose Snap layouts on
Windows (Electron has no hook to make a custom button the maximize button) and make us own every
state of them. The price is ~30 px of height above the sheet.

- **Not off screen:** with `--ozone-platform=headless` (CI's desktop tests) Electron 45 crashes
  drawing the buttons, so the window has the plain frame there; `e2e/titlebar.spec.ts` starts an
  Xvfb of its own.
- **Linux draws Chromium's buttons** (round, like GTK's), not Breeze's on KDE; they follow the
  desktop's button layout (GNOME's default: close only).
