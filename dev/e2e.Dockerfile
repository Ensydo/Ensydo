# The Playwright tests, for running the e2e suite against the Docker
# image (dev/compose.e2e.yaml). The repo is copied in rather than bind-mounted, so it also runs
# where the Docker daemon can't see the checkout (a CI runner's job containers).
# BASE=ensydo-android-emu: the same with the Android emulator (dev/android-emu.Dockerfile).
ARG BASE=ghcr.io/ensydo/mirror/mcr.microsoft.com/playwright:v1.65.1-noble@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579
FROM $BASE
WORKDIR /repo
# Node 26 (Playwright's image since 1.65) ships no corepack (--force: over the image's own yarn).
RUN npm install -g --force corepack@0.36.0 && corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches patches/
COPY apps/android/package.json apps/android/
COPY apps/cli/package.json apps/cli/
COPY apps/desktop/package.json apps/desktop/
COPY apps/extension/package.json apps/extension/
COPY apps/site/package.json apps/site/
COPY apps/web/package.json apps/web/
COPY packages/client/package.json packages/client/
COPY packages/core/package.json packages/core/
COPY packages/kernel/package.json packages/kernel/
COPY packages/release/package.json packages/release/
# Every workspace package: pnpm checks the install before each `pnpm exec`/`pnpm run` and installs
# what's missing, so a package left out here (site, desktop, release were) made every Playwright run
# in this image fetch ~550 packages (~150 MB) before its first test. Here it's a cached layer.
RUN pnpm install --frozen-lockfile
COPY . .
ENTRYPOINT ["/repo/dev/e2e-entry.sh"]
