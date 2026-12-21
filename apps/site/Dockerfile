# syntax=ghcr.io/ensydo/mirror/docker.io/docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# The website (apps/site) as a small static server: Astro builds it, Caddy serves it on 8080.
# Built from the repo root (it needs the workspace and the lockfile): CI's `image` job pushes it
# as ensydo-site:sha-<commit> and a release as ensydo-site:<version>.
FROM ghcr.io/ensydo/mirror/docker.io/library/node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS build
WORKDIR /app
# zstd for the precompressed files (below).
RUN corepack enable && apk add --no-cache zstd
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches patches/
COPY apps/site/package.json apps/site/
RUN pnpm install --frozen-lockfile --filter @ensydo/site
COPY apps/site apps/site
# The docs read these from outside apps/site: the encryption pages and the settings reference.
COPY docs/crypto.md docs/crypto-details.md docs/
COPY crates/ensydo-server/env-reference.ts crates/ensydo-server/
COPY packages/kernel/src/data/forge.ts packages/kernel/src/data/
# The CLI's command list (/docs/cli/commands/) and the changelog's sorting (/docs/changelog/). The
# changelog's history is apps/site/src/generated/git-log.txt, which CI writes before this build
# (apps/site/dev/git-log.sh; there's no .git in here).
COPY apps/cli/src/commands.ts apps/cli/src/
COPY packages/release/src/changelog.ts packages/release/src/conventional.ts packages/release/src/
# Reads the newest versions from app.ensydo.com and the repo's releases (download page); without a connection
# the page leaves them out.
RUN pnpm --filter @ensydo/site build
# Which pages and which release's facts this is (release.yml's `site` job; PcP4FokL): /version.json,
# so a deploy can tell which build a site serves. After the build: no cache lost.
ARG SITE_COMMIT=
ARG SITE_RELEASE=
RUN printf '{"commit":"%s","release":"%s"}\n' "$SITE_COMMIT" "$SITE_RELEASE" > apps/site/dist/version.json
# Precompressed: a .zst and a .gz next to every compressible file, which Caddy serves as they are
# (Caddyfile, `precompressed`) instead of compressing every response (ZoxpbZIq: it fits 128 MB).
RUN cd apps/site/dist && \
  find . -type f -size +255c \( -name '*.html' -o -name '*.css' -o -name '*.js' -o -name '*.mjs' \
    -o -name '*.json' -o -name '*.svg' -o -name '*.xml' -o -name '*.txt' -o -name '*.map' \
    -o -name '*.webmanifest' -o -name '*.ico' \) | \
  while read -r f; do zstd -q -19 -k "$f" && gzip -9 -c "$f" > "$f.gz" || exit 1; done && \
  echo "precompressed $(find . -name '*.zst' | wc -l) files"

FROM ghcr.io/ensydo/mirror/docker.io/library/caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS caddy
# The binary may bind low ports (a file capability), so it won't start with every capability
# dropped (compose.yaml); it serves on 8080 and needs none. And an empty /tmp for the final image.
RUN apk add --no-cache libcap && setcap -r /usr/bin/caddy && apk del libcap && \
  mkdir -p /out/root/tmp && chmod 1777 /out/root/tmp

# Nothing but Caddy (static), its config and the site: no shell, no apk (Aq2zw1u5).
FROM scratch
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
# The content types Caddy serves by (Go's own table lacks .woff2, .ico, .webmanifest, …).
COPY --from=caddy /etc/mime.types /etc/mime.types
# The CAs, for the visit counts' HTTPS to Umami (Caddyfile, /stats).
COPY --from=caddy /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
# Caddy's state goes to /tmp (a tmpfs on a read-only root, or this), writable by anyone like any
# /tmp (copied as a subdirectory, so it keeps its mode).
COPY --from=caddy /out/root/ /
ENV XDG_CONFIG_HOME=/tmp XDG_DATA_HOME=/tmp
COPY apps/site/Caddyfile apps/site/key-gate.html /etc/caddy/
COPY --from=build /app/apps/site/dist /srv
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/usr/bin/caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
# The same as labels, readable from the registry without pulling the image.
ARG SITE_COMMIT=
ARG SITE_RELEASE=
LABEL com.ensydo.site.commit=$SITE_COMMIT com.ensydo.site.release=$SITE_RELEASE
