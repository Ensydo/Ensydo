#!/bin/bash
# Builds the Flatpak bundle from the built app (pnpm --filter @ensydo/desktop build first):
#   apps/desktop/flatpak/build.sh [version]   # → apps/desktop/flatpak/out/ensydo-<version>-x86_64.flatpak
# or from source, offline, the way Flathub builds (com.ensydo.app.source.yml; no dist/ needed):
#   apps/desktop/flatpak/build.sh --from-source [version]   # the committed HEAD, not the worktree
#   ARCH=aarch64 apps/desktop/flatpak/build.sh --from-source …   # needs qemu-user binfmt on the host
# In a container (flatpak-builder needs --privileged), with the files going in and out through
# tar on stdin/stdout, not a bind mount: CI's job containers talk to the host's Docker, whose paths
# aren't theirs. Plain `docker run` (no image of our own: no buildx needed in CI). The runtimes
# stay in the Docker volume ensydo-flatpak (~2 GB) between builds.
#
# ENSYDO_FLATPAK_REPO_URL: the Flatpak remote the installed app updates from (`flatpak update`).
# Empty (the default, until hosting is decided): the bundle has no remote, so no updates.
set -euo pipefail
from_source=
[ "${1:-}" = --from-source ] && { from_source=1; shift; }
version=${1:-0.0.0}
here=$(cd "$(dirname "$0")" && pwd)
desktop=$(cd "$here/.." && pwd)
repo=$(cd "$desktop/../.." && pwd)
out=$here/out
arch=${ARCH:-x86_64}
manifest=com.ensydo.app.yml

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/flatpak"
sed -e "s/@VERSION@/$version/" -e "s/@DATE@/$(date -u +%F)/" "$here/com.ensydo.app.metainfo.xml" > "$stage/flatpak/com.ensydo.app.metainfo.xml"
if [ -n "$from_source" ]; then
  # The same app as com.ensydo.app.yml: the same permissions.
  diff <(grep '^  - --' "$here/com.ensydo.app.yml") <(grep '^  - --' "$here/com.ensydo.app.source.yml") >&2 ||
    { echo "finish-args of com.ensydo.app.yml and com.ensydo.app.source.yml differ" >&2; exit 1; }
  # A top folder: an archive source strips one (strip-components: 1).
  git -C "$repo" archive --format=tar --prefix=ensydo/ -o "$stage/flatpak/src.tar" HEAD
  # The sources of HEAD's lockfiles (the code is HEAD's), by their and the generator's checksum:
  # the node generator takes ~3 min.
  generated() { # <mode> <file in HEAD> <name staged next to the manifest>
    local key sources lock
    key=$( { git -C "$repo" show "HEAD:$2"; cat "$here/generate-sources.sh"; } | sha256sum | cut -c1-16)
    sources=$out/$1-sources-$key.json
    if [ ! -s "$sources" ]; then
      mkdir -p "$out"
      lock=$stage/$(basename "$2")
      git -C "$repo" show "HEAD:$2" > "$lock"
      "$here/generate-sources.sh" "$1" "$lock" > "$sources.tmp"
      rm -f "$out/$1"-sources-*.json
      mv "$sources.tmp" "$sources"
    fi
    cp "$sources" "$stage/flatpak/$3"
  }
  generated node pnpm-lock.yaml node-sources.json
  generated cargo crates/Cargo.lock cargo-sources.json
  generated wasm-bindgen-cli crates/Cargo.lock wasm-bindgen-cli-sources.json
  # Rust, the version crates/rust-toolchain.toml pins, by the checksums static.rust-lang.org
  # publishes: rustc and cargo for each arch, and the wasm32 std.
  rust=$(git -C "$repo" show HEAD:crates/rust-toolchain.toml | sed -n 's/^channel = "\([0-9]*\.[0-9]*\.[0-9]*\)"$/\1/p')
  [ -n "$rust" ] || { echo "crates/rust-toolchain.toml pins no x.y.z channel" >&2; exit 1; }
  rust_sum() { # <dist file without .tar.xz>
    local sum
    sum=$(curl -fsSL --retry 3 "https://static.rust-lang.org/dist/$1.tar.xz.sha256" | cut -d' ' -f1)
    [[ $sum =~ ^[0-9a-f]{64}$ ]] || { echo "no checksum for $1" >&2; exit 1; }
    echo "$sum"
  }
  rust_x64=$(rust_sum "rust-$rust-x86_64-unknown-linux-gnu")
  rust_arm64=$(rust_sum "rust-$rust-aarch64-unknown-linux-gnu")
  rust_wasm=$(rust_sum "rust-std-$rust-wasm32-unknown-unknown")
  # pnpm, the version HEAD's packageManager pins, by the registry's checksum (hex, for flatpak-builder).
  pnpm=$(git -C "$repo" show HEAD:package.json | node -e "let s='';process.stdin.on('data',d=>s+=d)
    .on('end',()=>console.log(JSON.parse(s).packageManager.replace(/^pnpm@/, '')))")
  pnpm_sum() { # <npm arch>
    curl -fsSL --retry 3 "https://registry.npmjs.org/@pnpm/exe.linux-$1/$pnpm" |
      node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const i=JSON.parse(s).dist.integrity;
        if(!i.startsWith('sha512-'))throw new Error(i);console.log(Buffer.from(i.slice(7),'base64').toString('hex'))})"
  }
  # Assigned first: a failed lookup in sed's arguments wouldn't stop the script.
  pnpm_x64=$(pnpm_sum x64)
  pnpm_arm64=$(pnpm_sum arm64)
  # Named after the app ID, as Flathub's linter wants it.
  manifest=com.ensydo.app.yml
  sed -e "s/@VERSION@/$version/" -e "s/@PNPM@/$pnpm/g" -e "s/@PNPM_X64@/$pnpm_x64/" \
    -e "s/@PNPM_ARM64@/$pnpm_arm64/" -e "s/@RUST@/$rust/g" -e "s/@RUST_X64@/$rust_x64/" \
    -e "s/@RUST_ARM64@/$rust_arm64/" -e "s/@RUST_WASM@/$rust_wasm/" "$here/com.ensydo.app.source.yml" > "$stage/flatpak/$manifest"
  # The manifest with what it names next to it, for lint.sh.
  rm -rf "$out/source" && mkdir -p "$out/source"
  cp "$stage/flatpak/"{"$manifest",node-sources.json,cargo-sources.json,wasm-bindgen-cli-sources.json,com.ensydo.app.metainfo.xml} "$out/source/"
else
  [ -f "$desktop/dist/main.cjs" ] || { echo "no $desktop/dist: pnpm --filter @ensydo/desktop build" >&2; exit 1; }
  cp "$here"/com.ensydo.app.yml "$here"/ensydo-desktop.sh "$stage/flatpak/"
  cp "$desktop/icons/icon-512.png" "$stage/flatpak/icon.png" # the bare cube, no tile
  cp -r "$desktop/dist" "$stage/dist"
  cp "$desktop/com.ensydo.app.desktop" "$stage/"
fi
# Electron's Linux build, the version package.json pins, by its published checksum.
electron=$(node -p "require('$desktop/package.json').devDependencies.electron")
base=https://github.com/electron/electron/releases/download/v$electron
sums=$(curl -fsSL --retry 3 "$base/SHASUMS256.txt")
electron_source() { # <flatpak arch> <electron arch>
  local file="electron-v$electron-linux-$2.zip" sum
  sum=$(grep " \*$file\$" <<< "$sums" | cut -d' ' -f1)
  [ -n "$sum" ] || { echo "no checksum for $file" >&2; exit 1; }
  printf '{"type":"archive","url":"%s/%s","sha256":"%s","dest":"electron","strip-components":0,"only-arches":["%s"]}' "$base" "$file" "$sum" "$1"
}
[ -n "$from_source" ] || # from source: the generator's sources have the zip
  echo "[$(electron_source x86_64 x64),$(electron_source aarch64 arm64)]" > "$stage/flatpak/electron.json"

# Fedora 44 for flatpak 1.18.4: Debian trixie's 1.16.6 (security update deb13u3, 2026-11) took the
# RESOLVE_BENEATH checks of flatpak's CVE fixes without 1.18.2's retry when openat2 answers EAGAIN
# (a rename or mount anywhere on the host while it resolves `..`), so on a busy runner a build
# step failed at random with "Extension org.freedesktop.Platform.GL.default has invalid merge-dirs"
# (flatpak/flatpak#6783; release 0.645.0, task ITIeV7vt).
image=ghcr.io/ensydo/mirror/docker.io/library/fedora:44@sha256:15da97ed9aa94dd3d92c3925eb89520f6c80e07ea7ee24cba848d1f8b6912b3e

repo_url=${ENSYDO_FLATPAK_REPO_URL:-}
mkdir -p "$out"
bundle="ensydo-$version-$arch.flatpak"
tar -C "$stage" -c . |
  docker run --rm -i --privileged -v ensydo-flatpak:/root/.local/share/flatpak \
    -e REPO_URL="$repo_url" -e BUNDLE="$bundle" -e MANIFEST="$manifest" -e ARCH="$arch" \
    -e OFFLINE="$from_source" "$image" bash -c '
    set -euo pipefail
    dnf -q -y install flatpak flatpak-builder unzip tar util-linux > /dev/null
    flatpak --version >&2
    flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
    mkdir /w && cd /w && tar --no-same-owner -x && chmod -R a+rX /w
    cd flatpak
    args=(--user --arch="$ARCH" --disable-rofiles-fuse --force-clean --default-branch=stable)
    if [ -n "$OFFLINE" ]; then
      # Everything first (runtimes, SDK extension, sources), then the build with no network at all:
      # what Flathub'"'"'s builders allow.
      flatpak-builder "${args[@]}" --install-deps-from=flathub --install-deps-only /w/build "$MANIFEST" >&2
      flatpak-builder "${args[@]}" --download-only /w/build "$MANIFEST" >&2
      unshare --net -- sh -c "! getent ahosts dl.flathub.org > /dev/null || { echo network up >&2; exit 1; }
        exec flatpak-builder $(printf "%q " "${args[@]}") --disable-download --repo=/w/repo /w/build $MANIFEST" >&2
    else
      flatpak-builder "${args[@]}" --install-deps-from=flathub --repo=/w/repo /w/build "$MANIFEST" >&2
    fi
    flatpak build-bundle --arch="$ARCH" /w/repo "/w/$BUNDLE" com.ensydo.app stable \
      --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo ${REPO_URL:+--repo-url="$REPO_URL"} >&2
    tar -C /w -c "$BUNDLE"' |
  tar -C "$out" -x
echo "Built $out/$bundle${repo_url:+ (updates from $repo_url)}"
