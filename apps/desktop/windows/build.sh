#!/bin/bash
# Builds the Windows installer on Linux, in the image CI's `windows` job runs in (Wine for
# electron-builder's NSIS step): apps/desktop/windows/build.sh [version]
# → apps/desktop/windows/out/ensydo-<version>-x64-setup.exe (+ latest.yml with an update URL).
# Run `pnpm --filter @ensydo/desktop build` first. ENSYDO_DESKTOP_UPDATE_URL: scripts/windows.ts.
# Bind-mounts the repo: works where Docker shares the path (e.g. not with a remote Docker daemon).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
# Wine 11 (Ubuntu 22.04, Node 24); the same image as release.yml's `windows` job and test/test.sh.
image=ghcr.io/ensydo/mirror/docker.io/electronuserland/builder:wine@sha256:f3a8d451994c881d0972e7b1846ee4d4fdc15eb41fc6b1f350b38cbf99ca90fe
docker run --rm -v "$repo:$repo" -w "$repo/apps/desktop" -e ENSYDO_DESKTOP_UPDATE_URL \
  -v ensydo-electron-builder:/root/.cache/electron-builder -v ensydo-electron:/root/.cache/electron \
  "$image" node node_modules/tsx/dist/cli.mjs scripts/windows.ts "${1:-0.0.0}"
