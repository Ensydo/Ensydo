# Desktop app

The web app's build in an Electron window, for Linux and Windows (macOS later): like the Android
app and the browser extension, a bundled app that talks to the chosen server with a token, or runs
without one (Get started). The plan, with its data rules: JbFUG8Wm.
Architecture: [docs/architecture.md](../../docs/architecture/desktop.md).

```sh
crates/ensydo-wasm/shim/build.sh --app    # first: the Rust kernel's WASM the web build runs on
pnpm --filter @ensydo/desktop build       # the web build + main/preload into dist/ (heavy)
ENSYDO_DEFAULT_SERVER=http://127.0.0.1:8790 pnpm --filter @ensydo/desktop build
pnpm --filter @ensydo/desktop start       # needs a display
pnpm --filter @ensydo/desktop test        # unit tests (src/)
pnpm --filter @ensydo/desktop test:e2e    # the built app, with Playwright's Electron support
```

CI: every pull request and merge-queue run checks the e2e (`desktop-e2e` in
`.github/workflows/ci.yml`, part of the required `gate`), and the Flatpak's check runs nightly
(`.github/workflows/nightly.yml`, job `flatpak`).

- `src/main.ts`: the window, the `app://local` scheme, the single instance lock, `ensydo://` links,
  the IPC the preload offers. `src/loopback.ts`: where a login in the system browser comes back
  (`http://127.0.0.1:<port>/auth`, RFC 8252; never `ensydo://`, which any program can claim). `src/preload.ts`: `window.ensydoDesktop`
  (apps/web/src/lib/native/desktop.ts). `src/origin.ts`: the origin and data folder, **never
  changed** (the data belongs to them).
- Electron's binary isn't fetched on `pnpm install` (`allowBuilds` in pnpm-workspace.yaml);
  `start` and `test:e2e` fetch it once. Linux needs GTK 3 and NSS (`libgtk-3-0t64 libnss3
libasound2t64` on Debian 13). Without a display the tests run with `--ozone-platform=headless`.
- `com.ensydo.app.desktop`: the Linux launcher, named like the app's ID (`APP_ID`, which the
  portals go by), which also makes the app the handler of `ensydo://` links and has a "Quick add"
  action.
- `flatpak/`: the Flatpak (Linux), its build and its check in GNOME and KDE (README there).
- `windows/`: the Windows installer (NSIS, cross-built with Wine), its updates (`src/updates.ts`),
  signing options and its check in Wine (README there).
- `src/background.ts`: running in the background. Closing the window hides it; the tray (Windows,
  KDE; GNOME has none, nothing depends on it), the start at login (on by default: a login item, the
  Background portal in a Flatpak, else an XDG autostart entry) and the quick-add window
  (`--quick-add`, `/quick-add` in apps/web): Alt+Shift+A through `globalShortcut` on Windows and
  through the GlobalShortcuts portal on Wayland (KDE Plasma 6, GNOME 48+), else a command the user
  binds; Settings › Desktop app turns it off and, on Windows and macOS, changes its keys. No X11
  code path.
- `src/backups.ts`: the daily encrypted backups into `~/Documents/Ensydo backups` (or a folder
  picked; 7 daily + 4 weekly kept), written for the web app's `backup.ts`, and the copy of the
  data into `before-update/` in the data folder before a start with another database version.
  Tests set `ENSYDO_DESKTOP_BACKUPS` for the folder.
- `dev/start-bench.ts`: how long the built app takes to start (navigation to the first screen with tasks), the first start of a new install and the next ones.
- `dev/portal-check`: the shortcut in GNOME and KDE sessions in containers, and what can't be
  checked there.
