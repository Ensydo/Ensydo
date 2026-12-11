# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
FROM node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Fixes to dependencies (pnpm patchedDependencies), applied as they're installed.
COPY patches patches/
# Android and the extension too: Settings → About credits their packages (apps/web/dev/licenses.ts).
COPY apps/android/package.json apps/android/
COPY apps/cli/package.json apps/cli/
COPY apps/extension/package.json apps/extension/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/client/package.json packages/client/
COPY packages/core/package.json packages/core/
RUN pnpm install --frozen-lockfile
# Only what the build reads (dev/build-sources.sh, which build-sources.test.ts holds to these
# lines), not the tests: a commit that changed none of it, with the same VERSION, is this layer and
# the build's again, which CI takes from the registry cache.
COPY tsconfig.base.json ./
COPY dev/heavy dev/
COPY apps/android/licenses.json apps/android/
COPY --exclude=**/*.test.ts packages/core packages/core/
COPY --exclude=**/*.test.ts packages/client packages/client/
COPY --exclude=**/*.test.ts --exclude=test apps/server apps/server/
COPY --exclude=**/*.test.ts --exclude=e2e* --exclude=playwright*.config.ts apps/web apps/web/
# The commit the build is from, shown in Settings. CI passes the newest commit that changed the
# build's sources (dev/build-sources.sh), so a commit that changed none of them gets the cached
# build; the image's own commit is COMMIT (the last stage).
ARG VERSION=dev
# SOURCEMAP=1: the web app with source maps, for the e2e coverage run only (apps/web/e2e/coverage.ts).
ARG SOURCEMAP=
# START_BUDGET: this build is the one apps/web/start-budget.json is measured on (dev/start-budget.ts).
RUN VERSION=$VERSION SOURCEMAP=$SOURCEMAP START_BUDGET=enforce pnpm build
# Brotli and gzip copies of the web app's files, which the server sends to browsers that take
# them (~4 MB of scripts on the first load → ~1 MB). Here, not in `pnpm build`: the Android app
# and the extension bundle the same build and would only carry the copies along.
RUN node apps/server/src/precompress.ts apps/web/build
# argon2 is a native module (prebuilt, also for musl) and stays out of the bundle: install the
# lockfile's version on its own for the runtime image.
RUN mkdir /native && cd /native \
    && npm install --omit=dev --no-audit --no-fund \
       "argon2@$(node -p "require('/app/apps/server/node_modules/argon2/package.json').version")" \
    && find /native/node_modules/argon2/prebuilds -name '*.node' ! -name '*.musl.node' -delete

# The runtime's files, gathered on Alpine: Node and the libraries it loads (musl, libstdc++,
# libgcc); argon2's prebuilt module needs no others. No pg_dump: database dumps run in a container
# of their own (deploy/backup.sh). /lib is a link to /usr/lib in the final image (merged /usr), so
# what Alpine has in /lib (the musl loader) goes to /usr/lib.
FROM node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS runtime
RUN set -eu; mkdir -p /rootfs/usr/local/bin /rootfs/usr/lib /owned/data/files; \
    cp /usr/local/bin/node /rootfs/usr/local/bin/; \
    ldd /usr/local/bin/node \
      | awk '$2 == "=>" { print $3 } $1 ~ /^\// { print $1 }' | sort -u \
      | while read -r lib; do cp -L "$lib" "/rootfs/usr/lib/${lib##*/}"; done; \
    # libc is the loader itself: a link, as on Alpine (a copy would be loaded a second time).
    ln -s "$(basename /lib/ld-musl-*.so.1)" "/rootfs/usr/lib/$(basename /lib/libc.musl-*.so.1)"

# The backup image (`--target backup`, released as ensydo-backup with the same version): pg_dump of
# the database's major version (postgres:18), rsync for the attachments and deploy/backup.sh, as
# the postgres user (70). It dumps when it starts and is healthy from then on, so the server can
# wait for it (depends_on service_healthy: a new version migrates only after a dump), then dumps
# daily.
FROM postgres:18-alpine@sha256:10a5c69a83035ab5239f5620d708520e8b28f5aa1f2b20143e6024532edadfb5 AS backup
RUN apk add --no-cache rsync
COPY --chmod=755 deploy/backup.sh /usr/local/bin/ensydo-backup
# The whole server, for moving it to another host (deploy/export-all.sh), run here by SSH.
COPY --chmod=755 deploy/export-all.sh /usr/local/bin/ensydo-export-all
RUN install -d -o postgres -g postgres /backups
USER postgres
HEALTHCHECK --interval=1m --start-period=1h --start-interval=2s CMD ["test", "-f", "/tmp/backup-ok"]
ENTRYPOINT ["ensydo-backup"]

# Distroless: no shell, no package manager, not even npm; just what the server runs. The base has
# CA certificates, time zones, /tmp and the user nonroot (65532), which the server runs as.
FROM gcr.io/distroless/static-debian13:nonroot@sha256:aafe993665bf6200db38a02c11a9351e782a84b6a45e7f33b6695638c88e3931
COPY --from=runtime /rootfs /
# /data/files for attachments: a volume mounted there starts out owned by the server's user. The
# `volume-owner` services (deploy/compose.yaml and the deployment's compose file) read that user from here.
COPY --from=runtime --chown=65532:65532 /owned /
WORKDIR /app
ARG VERSION=dev
# The image's commit, shown by /api/health (CI's; VERSION when not given).
ARG COMMIT=
# The commit count on main (/api/health; /api/app/latest offers no APK newer than this).
ARG BUILD=0
# LIBC: argon2's loader (node-gyp-build) takes a system without /etc/alpine-release for glibc and
# would load a glibc build into our musl Node (a segfault; only musl builds are left anyway).
# ENSYDO_: the app's prefix (ENV_PREFIX in packages/core).
ENV NODE_ENV=production \
    LIBC=musl \
    ENSYDO_VERSION=${COMMIT:-$VERSION} \
    ENSYDO_BUILD=$BUILD \
    ENSYDO_STATIC_DIR=/app/public \
    HOST=0.0.0.0 \
    PORT=8080
# The server is bundled (main.js, cli.js) except argon2; migrations are read from ../migrations.
COPY --from=build /app/apps/server/dist ./dist
COPY --from=build /native/node_modules ./node_modules
COPY --from=build /app/apps/server/migrations ./migrations
COPY --from=build /app/apps/web/build ./public
USER 65532:65532
EXPOSE 8080
# On the port the server listens on; /api/health fails when the database doesn't answer. Every
# second while it starts (the first minute): without a start interval Docker's first check comes
# after the 30 s interval, and everything that waits for a healthy app (compose's `service_healthy`,
# `up --wait`: every e2e, motion and dev-check stack, ensydo-billing after Ensydo) sat idle for ~30 s
# per step, ~1 min per stack.
HEALTHCHECK --interval=30s --timeout=5s --start-period=1m --start-interval=1s CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`, { signal: AbortSignal.timeout(4000) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]
