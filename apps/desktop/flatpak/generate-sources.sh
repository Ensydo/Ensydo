#!/bin/bash
# The npm packages of pnpm-lock.yaml as Flatpak sources (url + checksum each), for building from
# source offline (com.ensydo.app.source.yml; README "From source"):
#   apps/desktop/flatpak/generate-sources.sh [lockfile] > node-sources.json
# flatpak-node-generator's pnpm mode at a pinned commit of flatpak-builder-tools, in a throwaway
# Python container (the lockfile in through stdin, the JSON out on stdout: no bind mounts, so it
# runs from a CI job container too). ~3 min: it asks the registry for every package's checksum.
# Playwright's browsers are left out (tests only); Electron's zip and esbuild's binary come along.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
lock=${1:-$here/../../../pnpm-lock.yaml}
[ -f "$lock" ] || { echo "no $lock" >&2; exit 1; }
# flatpak-builder-tools master (pnpm mode with pnpm 12's lockfiles).
tools=9d86d336a39b9af38b86f114b6ce5820fe260f91
image=python:3.13-slim@sha256:7249d5587b78209a006dc4a3b5340678f84ea729239193aa559962cd8c1fce50
docker run --rm -i -e TOOLS="$tools" "$image" bash -c '
  set -euo pipefail
  { apt-get -qq update && apt-get -qq install -y --no-install-recommends git ca-certificates; } > /dev/null 2>&1
  pip -q --disable-pip-version-check install --root-user-action=ignore \
    "git+https://github.com/flatpak/flatpak-builder-tools.git@$TOOLS#subdirectory=node" >&2
  mkdir /w && cd /w && cat > pnpm-lock.yaml
  # v11: the store layout of pnpm 11 and 12.
  flatpak-node-generator pnpm pnpm-lock.yaml --pnpm-store-version v11 --no-playwright-browsers \
    -o node-sources.json >&2
  cat node-sources.json' < "$lock"
