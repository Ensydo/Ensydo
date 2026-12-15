# The Flatpak (Linux)

```sh
crates/ensydo-wasm/shim/build.sh --app           # the Rust kernel's WASM the app runs on
pnpm --filter @ensydo/desktop build              # the app (dist/)
apps/desktop/flatpak/build.sh 1.2.3            # → out/ensydo-1.2.3-x86_64.flatpak
flatpak install --user out/ensydo-1.2.3-x86_64.flatpak   # the runtimes come from Flathub
flatpak run com.ensydo.app
apps/desktop/flatpak/build.sh --from-source 1.2.3   # the same from source, offline (below); no dist/ needed
apps/desktop/flatpak/test/test.sh gnome|kde <old.flatpak> <new.flatpak>   # the check below
```

- **`com.ensydo.app.yml`:** Freedesktop 25.08 with `org.electronjs.Electron2.BaseApp` (zypak for
  Chromium's sandbox). It packs the built `dist/` and Electron's own Linux build (the version
  package.json pins, by the checksum Electron publishes; `build.sh` writes `electron.json`), so
  every source is declared and the build runs offline. No flatpak-node-generator: the main process
  and preload are bundled by esbuild with no runtime dependencies, so there's no `node_modules` to
  vendor; the web build is files. `com.ensydo.app.source.yml` builds the same app from source
  ("From source" below), the way Flathub needs it.
- **Permissions:** Wayland only (`--socket=wayland`, no X11 or fallback-x11; `ensydo-desktop.sh`
  passes `--ozone-platform=wayland`), the GPU, the network, notifications, KDE's tray
  (`org.kde.StatusNotifierWatcher`), the Secret Service for safeStorage (`--password-store=gnome-libsecret`:
  GNOME Keyring, KWallet 6, KeePassXC) and the default backup folder (`xdg-documents/Ensydo backups`).
  The portals need none: GlobalShortcuts (quick add), Background (start at login), FileChooser (a
  backup folder picked in Settings comes back as a document portal path the app keeps writing to).
  Window decorations: Chromium draws its own title bar where the compositor doesn't (GNOME,
  `WaylandWindowDecorations`), KDE draws its own.
- **IDs:** the Flatpak ID is the app's `APP_ID` (`src/origin.ts`) and the `.desktop` file's name: the
  portals go by it. The data is in `~/.var/app/com.ensydo.app/config/com.ensydo.app/`, so changing
  the ID loses it.
- **Updates:** `ENSYDO_FLATPAK_REPO_URL` sets the Flatpak remote the installed app updates from
  (`flatpak update`). Unset (now: where to host it isn't decided) the bundle has none, and a new
  version is installed over the old one by hand (`flatpak install --user <new>.flatpak`; the data
  stays). The release builds the bundle (release.yml, `desktop`) and attaches it.

## From source (`com.ensydo.app.source.yml`)

`build.sh --from-source <version>` builds the same app the way Flathub builds apps: from source
inside flatpak-builder, with **no network** during the build (yD6GwhmF). What goes in, each by
checksum:

- **The code:** `git archive` of the committed HEAD (`src.tar`, top folder `ensydo/`; a dirty
  worktree's changes are not in it).
- **The npm packages:** `generate-sources.sh node` turns `pnpm-lock.yaml` into `node-sources.json` with
  `flatpak-node-generator pnpm … --pnpm-store-version v11 --no-playwright-browsers`
  (flatpak-builder-tools at a pinned commit, in a Python container, ~3 min; 1,750 packages, the whole
  lockfile). Its sources fill a pnpm store in `flatpak-node/pnpm-store`, append `storeDir:` to
  `../pnpm-workspace.yaml` (the build merges that into the workspace's own), and bring Electron's
  zip (`flatpak-node/cache/electron/`) and esbuild's binary for each arch.
- **pnpm:** `@pnpm/exe.linux-x64` / `-arm64`, the version of `packageManager`, from the registry.
- **Node:** the SDK extension `org.freedesktop.Sdk.Extension.node24`.
- **The Rust kernel's WASM** (every client ships it; the desktop build has no opt-out, and the
  build runs `crates/ensydo-wasm/shim/build.sh --app` before it), from three more pieces, each a
  module or sources file:
  - `cargo-sources.json`: every crate of `crates/Cargo.lock` by checksum (363), from
    `generate-sources.sh cargo` (flatpak-cargo-generator at the same pinned flatpak-builder-tools
    commit). It fills `cargo/vendor` and a `CARGO_HOME/config` that redirects crates-io to it; the
    `ensydo` module sets `CARGO_HOME` to it and `CARGO_NET_OFFLINE`.
  - **Module `rust`:** rustc, cargo and the wasm32-unknown-unknown std at the version
    `crates/rust-toolchain.toml` pins, from static.rust-lang.org by the checksums it publishes
    (`build.sh` looks them up like pnpm's), installed in `/app/rust` and dropped again (`cleanup`).
    **Not the SDK extension `rust-stable`:** its 25.08 branch ships Rust 1.98.1 while
    `crates/Cargo.toml` says `rust-version = "1.100"` (cargo refuses), and it has no wasm32 std at
    all (only the host's and, on arm, a compat target's). A rustup-less build ignores
    `rust-toolchain.toml`, so the module pins the same version by hand.
  - **Module `wasm-bindgen-cli`:** the version `crates/Cargo.lock` pins for `wasm-bindgen` (`shim/build.sh`
    refuses another), built from its `.crate` and the crates of the `Cargo.lock` that ships in it
    (253), both in `wasm-bindgen-cli-sources.json` (`generate-sources.sh wasm-bindgen-cli`, which
    checks the download against the crates.io index). `cargo install --offline --locked` puts it in
    `/app/wasm-bindgen-cli/bin`, on the `ensydo` module's PATH, and drops it again.

The sources are generated on every build (cached in `out/` by the lockfile's hash), not committed:
nothing can go stale, so no check that they match the lockfile. The build then runs
`pnpm install --offline --frozen-lockfile --trust-lockfile --ignore-scripts` (`--trust-lockfile`:
no registry metadata offline, which `minimumReleaseAge` would ask for; no install script is
needed), `crates/ensydo-wasm/shim/build.sh --app` (offline, on the vendored crates), `pnpm --filter @ensydo/desktop build` (with `VERSION` = the bundle's version, as there's no git: Settings → About shows `0.672.0`, or `0.671.1-main.<sha>` in the nightly, where the release's own build shows the commit) and installs
like `com.ensydo.app.yml`. `build.sh` downloads everything first, then runs flatpak-builder with
`--disable-download` under `unshare --net`, so a build that still reached for the network fails.
The permissions are `com.ensydo.app.yml`'s; `build.sh` stops when the two lists differ.

- **Who uses it:** the nightly (`nightly.yml`) builds main from source and runs the GNOME/KDE check
  and `lint.sh` on it. The release keeps packing its own web build (`build.sh <version>`, faster,
  the same `dist/`); switching it is one flag.
- **Results (x86_64):** builds offline in ~14 min (sources downloaded
  fresh; ~1.2 GB), bundle 105 MB like the other; Settings → About's `licenses.json` is the same
  (409.7 kB, every part's packages are installed); GNOME and KDE checks green on two from-source
  bundles.
- **aarch64:** not built yet. `ARCH=aarch64 build.sh --from-source` is wired (pnpm, Electron and
  esbuild have their arm64 sources), but it needs qemu-user registered with binfmt on the host,
  which the build hosts lacked. Flathub builds aarch64 on native builders.
- **`lint.sh <bundle>`:** Flathub's `flatpak-builder-lint` (from `org.flatpak.Builder`, as Flathub
  runs it) on `out/source/com.ensydo.app.yml` and the bundle. Red on any error except the
  screenshots' (`metainfo-missing-screenshots`, `appstream-screenshots-not-mirrored-in-ostree`),
  which come with the submission. Warnings left: `finish-args-only-wayland` (the plan) and
  `runtime-update-available-to-…-26.08` (both manifests are on 25.08).

## Flathub

Flathub's rules (docs.flathub.org, "Requirements" and the generative-AI policy of 2026-09):
source-available apps are built entirely from source, offline, every source with a checksum (the
section above does that). **The Flathub manifest must contain no AI-generated or AI-assisted
content, and agents must not open, write or answer Flathub PRs.** So the Flathub manifest, its repo
and the PRs are the maintainer's own; nothing here is meant to be copied into them. What it needs,
in prose:

- **The file:** `com.ensydo.app.yml` in the Flathub repo, the same top part as ours (ID, runtime
  and SDK 25.08 or newer, `org.electronjs.Electron2.BaseApp` of the same version, the node24 SDK
  extension, `command: ensydo-desktop`, the same finish-args) and the modules `rust`,
  `wasm-bindgen-cli` and `ensydo`. Flathub's own way to Rust is the SDK extension `rust-stable`;
  on 25.08 it can't build the kernel (see "From source": Rust 1.98.1 against `rust-version` 1.100,
  and no wasm32 std), so the `rust` module's checksummed toolchain stands in for it, which the reviewers may object
  to. The maintainer decides.
- **The `ensydo` module's sources:** a `git` source of the public repo with `tag` and `commit` (instead of
  our `src.tar`); the two `@pnpm/exe.linux-*` archives (arch-specific, sha512 from the registry's
  `dist.integrity`, converted to hex); the generated `node-sources.json`, `cargo-sources.json` and
  `wasm-bindgen-cli-sources.json`, committed next to the manifest (regenerate them per update:
  `apps/desktop/flatpak/generate-sources.sh node|cargo|wasm-bindgen-cli <the tag's lockfile>`).
- **The module's commands:** the same steps as `com.ensydo.app.source.yml`: merge the generated
  `pnpm-workspace.yaml` into the checkout's, the offline install, `shim/build.sh --app`, the
  desktop build with `VERSION`
  set to the release, unpack Electron's zip into `/app/lib/ensydo`, the app into its
  `resources/app`, and install the launcher, desktop file, metainfo and icon from the checkout.
- **Per update:** bump `tag`/`commit`, regenerate the three sources files, check the pnpm
  version against `packageManager` and Rust's against `rust-toolchain.toml` (with their checksums), run `flatpak-builder-lint` (or `lint.sh` here on our build).

**Metainfo** (`com.ensydo.app.metainfo.xml`, upstream, ours): developer, homepage, branding,
OARS rating and a release are in. Before submitting: screenshots (`pnpm screenshots`, hosted at a
stable URL), the whole release history instead of the one release `build.sh` fills in, and a
`vcs-browser` URL once the repo is public.

**AI disclosure (draft for the submission):** Ensydo's code is written almost entirely by AI
agents (Claude) under the maintainer's direction and review: the app (web, desktop, Android, server,
CLI, extension), its tests, build and packaging scripts, this from-source build included. The
Flathub manifest and the submission are written by the maintainer, without AI.

**Open items:**

- App ID verification: `com.ensydo.app` is verified through
  `https://ensydo.com/.well-known/org.flathub.VerifiedApps.txt`.
- Cadence: Flathub doesn't want daily updates, so Flathub gets a slower release train.
- aarch64 (above), and the runtime update to 26.08 for both manifests.

## The check (`test/`)

`test.sh` runs dev/portal-check's GNOME 48 or KDE Plasma 6 session (headless, in a container) with
Flatpak, installs the old bundle and drives it over its debugging port (`probe.mjs`):

- the GlobalShortcuts portal takes the shortcut **with the app's ID**: KDE files it under
  the app's ID and pressing it opens quick add, whose task lands in the database; GNOME doesn't
  drop the bind anymore (outside a Flatpak it did, "invalid app_id"), it asks the user (its dialog);
- the Background portal turns on the start at login for `com.ensydo.app`;
- a backup goes into `~/Documents/Ensydo backups` (the folder permission);
- Change folder asks the FileChooser portal (`Handling OpenFile`; nobody answers it there);
- a folder given through the document portal (what a pick returns) is kept, and after updating to
  the new bundle and starting again the task is still there, Settings shows the folder where it
  really is (`~/Picked backups`, from the Documents portal's `GetHostPaths`, not the
  `/run/user/…/doc/…` path) and a backup lands in that folder.

What goes into the container (the session scripts, `test/`, the bundles, Playwright for
`probe.mjs`) goes in through tar on stdin, not a bind mount, so it runs from a CI job container
too. **Nightly** (`.github/workflows/nightly.yml`, job `flatpak`, on a GitHub-hosted runner, which
gives `--privileged` containers; EoSCLRu6): the newest release's bundle as the old one, main's code
as the new one (`<version>-main.<sha>`), GNOME then KDE, then Flathub's linter; Run workflow on a
branch tries that branch. It gates nothing.

Results: both green (on a PC with a GPU too: the app runs with `--disable-gpu` there). Not covered: zypak's sandbox (everything there runs as root,
which Chromium only allows with `--no-sandbox`), anything painted (no GPU: no screenshots, so the
title bar's look needs a real session), and GNOME's bind dialog itself.

Since encryption at rest the device's storage is ciphertext, so `probe.mjs` looks for the
quick-added task's row in the main window (green again since VgpmSNvw's quick-add
fix, GNOME and KDE). The bundle builds in `fedora:44`
(flatpak 1.18.4): Debian trixie's 1.16.6 aborted at random with "invalid merge-dirs" on busy
hosts (ITIeV7vt).
