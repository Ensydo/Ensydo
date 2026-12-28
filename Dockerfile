# syntax=ghcr.io/ensydo/mirror/docker.io/docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# The app's image: the Rust server (crates/ensydo-server) serving the web app built on the Rust
# kernel (the WASM), distroless, no Node (RTiwfx33).

# rust-toolchain.toml's compiler, on musl: a static binary for distroless/static. Bump it (and
# `rust` below) with that file: RUSTUP_TOOLCHAIN has rustup use the image's own toolchain, so the
# build doesn't download the file's clippy and rustfmt. The server builds on this alone, so it
# starts at once, in parallel with the WASM's tools and build below.
FROM ghcr.io/ensydo/mirror/docker.io/library/rust:1.100.1-alpine@sha256:2f8c15e04967a212aa08ed42123f793030e0db65b3d5da840b54cc48ef4bd51b AS toolchain
ENV RUSTUP_TOOLCHAIN=1.100.1
WORKDIR /src

# wasm-bindgen's CLI for the web app's kernel: the prebuilt release (static) at the version
# Cargo.lock pins, checked against crates/dev/wasm-bindgen.sha256 (not `cargo install`, ~2 min of
# compiling); a download of a few seconds, so it may run again on every change to Cargo.lock.
FROM toolchain AS wasm-bindgen
COPY crates/Cargo.lock /tmp/wasm-bindgen/
COPY crates/dev/wasm-bindgen-install.sh crates/dev/wasm-bindgen.sha256 /tmp/wasm-bindgen/dev/
RUN /tmp/wasm-bindgen/dev/wasm-bindgen-install.sh /usr/local/bin && rm -r /tmp/wasm-bindgen

# What builds the WASM: the same compiler on Debian, whose allocator (glibc's) lets rustc build it
# in a bit over half the time Alpine's (musl's) takes: 92 s instead of 165 on four cores
# (xDzlhfj8). The WASM doesn't link the system's libc, so only the server needs the musl one.
FROM ghcr.io/ensydo/mirror/docker.io/library/rust:1.100.1-slim-trixie@sha256:ad7ede69a91f2774ba938f9beeb7971568f056854f269b7be7b27cfb4d72062e AS rust
ENV RUSTUP_TOOLCHAIN=1.100.1
WORKDIR /src
RUN rustup target add wasm32-unknown-unknown
COPY --from=wasm-bindgen /usr/local/bin/wasm-bindgen /usr/local/bin/

# The kernel's WASM and its JS glue (crates/ensydo-wasm/shim/build.sh --app: crates/target/shim-pkg).
# Each Rust stage has its own registry cache: a shared `sharing=locked` one would hold the server's
# build until the WASM's had finished.
# Of the workspace only the crates it's built from (packages/release src/wasm-stage.test.ts holds
# the list to their manifests) and the others' manifests, which cargo reads, each with an empty
# lib.rs: a change to the server or the core gets this layer from the cache instead of ~3 min of
# building the same WASM again.
FROM rust AS wasm
COPY crates/Cargo.toml crates/Cargo.lock crates/rust-toolchain.toml crates/
COPY --parents crates/*/Cargo.toml ./
RUN for c in crates/*/; do mkdir "$c/src" && touch "$c/src/lib.rs"; done
COPY --exclude=tests --exclude=examples --exclude=fixtures crates/ensydo-types crates/ensydo-types/
COPY --exclude=tests --exclude=examples --exclude=fixtures crates/ensydo-kernel crates/ensydo-kernel/
COPY crates/ensydo-wasm crates/ensydo-wasm/
RUN --mount=type=cache,id=ensydo-wasm-registry,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,id=ensydo-wasm-target,target=/src/crates/target \
    crates/ensydo-wasm/shim/build.sh --app && cp -r crates/target/shim-pkg /shim-pkg

# The server; build.rs embeds its migrations (crates/ensydo-server/migrations).
FROM toolchain AS server
COPY crates crates
WORKDIR /src/crates
# The workspace's release profile is the WASM's (size first, panic=abort); the server wants speed
# (argon2's lanes run one after another here, where node-argon2 used threads) and a panic that
# ends one request, not the process.
ENV CARGO_PROFILE_RELEASE_OPT_LEVEL=3 CARGO_PROFILE_RELEASE_PANIC=unwind
RUN --mount=type=cache,id=ensydo-server-registry,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,id=ensydo-server-target,target=/src/crates/target \
    cargo build --locked --release -p ensydo-server && \
    cp target/release/ensydo-server /ensydo-server && \
    mkdir -p /owned/data/files

# The web app. Its COPY lines up to `pnpm build` are dev/build-sources.sh's files
# (packages/release src/build-sources.test.ts holds the two to each other), not the tests: a commit
# that changed none of them, with the same VERSION and WASM, is this layer and the build's again,
# which CI takes from the registry cache.
FROM ghcr.io/ensydo/mirror/docker.io/library/node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Fixes to dependencies (pnpm patchedDependencies), applied as they're installed.
COPY patches patches/
# The extension too: Settings → About credits its packages (apps/web/dev/licenses.ts).
COPY apps/cli/package.json apps/cli/
COPY apps/extension/package.json apps/extension/
COPY apps/web/package.json apps/web/
COPY packages/client/package.json packages/client/
COPY packages/kernel/package.json packages/kernel/
COPY packages/test-support/package.json packages/test-support/
RUN pnpm install --frozen-lockfile
# The big files the build takes out of node_modules as they are, compressed here for the last step
# below: half of its work, and only new dependencies change them (dev/precompress.ts).
COPY dev/precompress.ts dev/
RUN cd apps/web/node_modules && node /app/dev/precompress.ts --ahead /precompressed \
    onnxruntime-web/dist/ort-wasm-simd-threaded.wasm \
    tesseract.js-core/tesseract-core-simd-lstm.wasm.js \
    pdfjs-dist/legacy/build/pdf.worker.min.mjs
COPY tsconfig.base.json ./
COPY dev/heavy dev/
COPY --exclude=**/*.test.ts packages/client packages/client/
COPY --exclude=**/*.test.ts packages/kernel packages/kernel/
COPY --exclude=**/*.test.ts --exclude=e2e* --exclude=playwright*.config.ts apps/web apps/web/
# The kernel's WASM, which @ensydo/kernel loads (packages/kernel/src/runtime-browser.ts).
COPY --from=wasm /shim-pkg crates/target/shim-pkg/
# The commit the build is from, shown in Settings. CI passes the newest commit that changed the
# build's sources (dev/build-sources.sh), so a commit that changed none of them gets the cached
# build; the image's own commit is COMMIT (the last stage).
ARG VERSION=dev
# SOURCEMAP=1: the web app with source maps, for the e2e coverage run only (apps/web/e2e/coverage.ts).
ARG SOURCEMAP=
# START_BUDGET: this build is the one apps/web/start-budget.json is measured on (dev/start-budget.ts).
RUN VERSION=$VERSION SOURCEMAP=$SOURCEMAP START_BUDGET=enforce pnpm --filter @ensydo/web build
# Brotli and gzip copies of the web app's files, which the server sends to browsers that take
# them (~4 MB of scripts and the WASM on the first load → ~2.5 MB). Here, not in `pnpm build`: the
# Android app and the extension bundle the same build and would only carry the copies along.
RUN node dev/precompress.ts apps/web/build --store /precompressed

# What the image takes from the server's and the web app's builds, alone. CI builds each on a
# runner of its own and hands them to the image's build as named contexts (ci.yml `image-server`,
# `image-web`), which then skips the stages behind them.
FROM scratch AS server-out
COPY --from=server /ensydo-server /ensydo-server
COPY --from=server /owned /owned

FROM scratch AS web-out
COPY --from=build /app/apps/web/build /public

# Distroless: no shell, no package manager, no Node; just the server's static binary. The base has
# CA certificates (outbound HTTPS), time zones, /tmp and the user nonroot (65532), which the server
# runs as.
FROM ghcr.io/ensydo/mirror/gcr.io/distroless/static-debian13:nonroot@sha256:aafe993665bf6200db38a02c11a9351e782a84b6a45e7f33b6695638c88e3931
COPY --from=server-out /ensydo-server /ensydo-server
# /data/files for attachments (FILES_DIR): a volume mounted there starts out owned by the server's
# user. The `volume-owner` service (compose.example.yaml, the deployment's compose file) reads that
# user from here.
COPY --from=server-out --chown=65532:65532 /owned /
WORKDIR /app
COPY --from=web-out /public ./public
ARG VERSION=dev
# The image's commit, shown by /api/version (CI's; VERSION when not given).
ARG COMMIT=
# The commit count on main (/api/version; /api/app/latest offers no APK newer than this).
ARG BUILD=0
# ENSYDO_: the app's prefix (ENV_PREFIX in packages/kernel src/data/app-env.ts).
ENV ENSYDO_VERSION=${COMMIT:-$VERSION} \
    ENSYDO_BUILD=$BUILD \
    ENSYDO_STATIC_DIR=/app/public \
    HOST=0.0.0.0 \
    PORT=8080
USER 65532:65532
EXPOSE 8080
# On the port the server listens on; /api/health fails when the database doesn't answer. Every
# second while it starts (the first minute): without a start interval Docker's first check comes
# after the 30 s interval, and everything that waits for a healthy app (compose's `service_healthy`,
# `up --wait`: every e2e and motion stack, ensydo-billing after Ensydo) sat idle for ~30 s
# per step, ~1 min per stack.
HEALTHCHECK --interval=30s --timeout=5s --start-period=1m --start-interval=1s CMD ["/ensydo-server", "health"]
# Admin commands: `docker compose exec app /ensydo-server <command>` (`/ensydo-server help`).
CMD ["/ensydo-server"]
