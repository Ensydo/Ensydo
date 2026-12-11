# The Flatpak packs the built app and Electron's release; no update remote by default

`apps/desktop/flatpak`.

- **The release's manifest packs `dist/` and Electron's own Linux zip (pinned by its published checksum), not a build from source.** **Why:** the main process and preload are esbuild bundles without runtime dependencies, so there is nothing to vendor, and every source is still declared (the build runs offline). A second manifest (`com.ensydo.app.source.yml`, `build.sh --from-source`) builds the same app from source, offline, the way Flathub needs it.
- **The Flatpak ID is `com.ensydo.app`, the app's `APP_ID`.** **Why:** the portals (GlobalShortcuts, Background) know the app by it and by its `.desktop` file, and the data folder follows it (`~/.var/app/com.ensydo.app/`), so changing it loses the data.
- **The Secret Service (`--password-store=gnome-libsecret`) for safeStorage, not KWallet's own API.** **Why:** one D-Bus name in the sandbox (`org.freedesktop.secrets`) covers GNOME Keyring, KWallet 6 and KeePassXC.
- **No update remote unless the build sets one:** the bundle is a release file; `ENSYDO_FLATPAK_REPO_URL` adds the remote.
