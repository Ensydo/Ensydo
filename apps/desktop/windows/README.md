# Windows installer

The desktop app for Windows: an NSIS installer from electron-builder (`scripts/windows.ts`),
cross-built on Linux. CI attaches `ensydo-X.Y.Z-x64-setup.exe` to every release (release.yml,
job `windows`). The plan and its data rules: JbFUG8Wm.

```sh
crates/ensydo-wasm/shim/build.sh --app                  # the Rust kernel's WASM the app runs on
pnpm --filter @ensydo/desktop build                     # the app (heavy)
apps/desktop/windows/build.sh 1.2.3                   # → windows/out/ensydo-1.2.3-x64-setup.exe
ENSYDO_DESKTOP_UPDATE_URL=https://… windows/build.sh 1.2.3   # with updates from there (+ latest.yml)
apps/desktop/windows/test/test.sh <old dir> <new dir> # install, update, uninstall in Wine
```

## What it does

- **Per user, no admin:** `%LOCALAPPDATA%\Programs\Ensydo`, a Start menu entry `ensydo`, an entry in
  Settings › Apps. One click, no questions; the app starts when it's done.
- **The data stays out of the installer's reach:** `%APPDATA%\com.ensydo.app` (`DATA_DIR`,
  src/origin.ts). Uninstalling keeps it (`deleteAppDataOnUninstall: false`), so installing again
  finds every task. Only "Delete everything" in the app deletes data.
- **`ensydo://`** (the login redirect): the app registers it in HKCU at every start
  (`setAsDefaultProtocolClient`); uninstalling removes it again (`installer.nsh`), an update doesn't.
- **Backups:** `Documents\Ensydo backups` (src/backups.ts), and before a start with a new database
  format a copy of the data into `%APPDATA%\com.ensydo.app\before-update\`.
- **Names** (`PRODUCT` in scripts/windows.ts for files, `productName` Ensydo, `APP_ID`): the app ID
  is also the Start menu entry's AppUserModelID (notifications). Changing `DATA_DIR` loses the local
  data; the product name and install folder can change freely (a new name installs beside the old
  one, though: uninstall that).

## Updates

electron-updater (src/updates.ts), only if the build has an update URL: `ENSYDO_DESKTOP_UPDATE_URL`
puts `resources\app-update.yml` into the app (electron-updater's generic provider: a folder with
`latest.yml`, the installer and its `.blockmap`, all three from `windows/out`). Only over https and
only with signed installers: the build refuses a URL without `ENSYDO_WINDOWS_PUBLISHER` (the
signing certificate's subject name, which goes into `app-update.yml` as `publisherName`), and the
app refuses an `app-update.yml` without both, so it installs only updates signed by that
publisher. Unsigned, electron-updater would trust whatever the update host serves (its
`latest.yml` holds the checksum too). A feed on `127.0.0.1`/`localhost` (the Wine test below) needs
neither. **Unset for now**:
where updates are hosted is undecided, so released apps never
check. Wiring it up is still open (Qoksx6dy; the same question for the Flatpak remote).

With a URL the app checks at start and every 4 hours, downloads in the background, and installs
once no window of it shows (closed to the background, or quitting): silently, then it starts again
in the background (`hiddenOnce`). An open window is never closed under the user.

## Signing

None. Windows SmartScreen shows "Windows protected your PC" on the first start of each new
installer until it has a reputation (More info → Run anyway), and updates stay off until it is
signed (above). Options:

- **Azure Trusted Signing** (Microsoft's "Artifact Signing"): about 10 $/month, no hardware token,
  signs from CI via a service principal; electron-builder supports it (`win.azureSignOptions`).
  Needs an organisation with 3 years of history, or an individual in the US/Canada (check the
  current eligibility rules). Cheapest fit for us.
- **OV code signing certificate** (Sectigo, SSL.com, Certum, …): roughly 200–400 $/year, the key on
  a hardware token or a cloud HSM (required since 2023), so CI signs through the vendor's cloud
  signing service. SmartScreen reputation still has to build up per certificate.
- **EV certificate:** 300–600 $/year. Since 2024 it no longer skips SmartScreen's reputation, so
  it's not worth the extra.
- **Certum open source certificate** (~30 €/year), if the repo is public under the AGPL by then.
- The **Microsoft Store** (MSIX via electron-builder's `appx` target) signs for us and needs no
  certificate (a one-time developer account fee), but updates go through the Store.

## The check in Wine (`test/test.sh`)

Two builds made with `ENSYDO_DESKTOP_UPDATE_URL=http://127.0.0.1:8765/` (versions old and new), in
Wine 11 with a virtual display: the old installer silently installs per user with its Start menu
and uninstall entries; the app starts, Get started, a task added through the quick-add command (a
second start hands it to the running app); `ensydo://` is registered; the app finds the new version
on its own, downloads it, doesn't install while the window shows, installs once it's closed and is
running again in the background; started again, the task is there; uninstalling removes the app,
the Start menu entry and `ensydo://` but keeps `%APPDATA%\com.ensydo.app`; installing again shows the
task. Screenshots land in `windows/out/test/`.

Wine stand-ins: its `powershell.exe` and `findstr.exe` are stubs that tell the installer the app
is running, so test.sh removes them (the installer then sees no running app, as on a Windows with
it closed). Wine 8 (Debian) builds the installer but can't run Electron.

**The window colour (`test/flash.sh [<dist>]`):** Electron for Windows runs the built app unpacked
in Wine (no installer), in the dark theme; the window is minimized and restored and the screen
grabbed right after. Red when a restored window is light (Chromium's default white background,
aFmHElwN). A window that grows shows X11's white in the new part in Wine whatever the app sets, so
that case needs a real Windows.

**Only a real Windows can show:** SmartScreen and Defender on the unsigned installer; the
installer's "Ensydo is running, close it" check (PowerShell/tasklist); `ensydo://` links from a real
browser; the global shortcut Alt+Shift+A, the tray and notifications; start at login; what it
looks like (DPI, the title bar). Checking these on a real Windows: WIkEE9D0.
