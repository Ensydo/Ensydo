# The Rust server's image (crates/ensydo-server). Deploys nowhere: CI's API job (api.yml) builds it
# and runs the black-box API suite against it, next to the TS server's image. Built from the repo
# root, like the main Dockerfile: `docker build -f crates/ensydo-server/Dockerfile -t ensydo-rs .`
# rust-toolchain.toml's compiler, on musl: a static binary for distroless/static. Bump it with that
# file: RUSTUP_TOOLCHAIN has rustup use the image's own toolchain, so the build doesn't download the
# file's clippy, rustfmt and wasm32 target.
FROM ghcr.io/ensydo/mirror/docker.io/library/rust:1.100.1-alpine@sha256:2f8c15e04967a212aa08ed42123f793030e0db65b3d5da840b54cc48ef4bd51b AS build
ENV RUSTUP_TOOLCHAIN=1.100.1
WORKDIR /src
# build.rs embeds the migrations from apps/server/migrations.
COPY apps/server/migrations apps/server/migrations
COPY crates crates
WORKDIR /src/crates
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/crates/target \
    cargo build --locked --release -p ensydo-server && \
    cp target/release/ensydo-server /ensydo-server && \
    mkdir -p /owned/data/files

# The same base as the TS image: CA certificates, time zones, the user nonroot (65532).
FROM ghcr.io/ensydo/mirror/gcr.io/distroless/static-debian13:nonroot@sha256:aafe993665bf6200db38a02c11a9351e782a84b6a45e7f33b6695638c88e3931
COPY --from=build /ensydo-server /ensydo-server
# /data/files for attachments (FILES_DIR), as in the TS image: owned by the server's user, so it
# can write there and a volume mounted there starts out owned by it.
COPY --from=build --chown=65532:65532 /owned /
ARG VERSION=dev
ARG COMMIT=
ARG BUILD=0
ENV ENSYDO_VERSION=${COMMIT:-$VERSION} \
    ENSYDO_BUILD=$BUILD \
    HOST=0.0.0.0 \
    PORT=8080
USER 65532:65532
EXPOSE 8080
# As the TS image's: every second while it starts, then every 30 s.
HEALTHCHECK --interval=30s --timeout=5s --start-period=1m --start-interval=1s CMD ["/ensydo-server", "health"]
CMD ["/ensydo-server"]
