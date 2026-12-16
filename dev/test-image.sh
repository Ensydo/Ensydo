#!/usr/bin/env bash
# The e2e test image (dev/e2e.Dockerfile) as CI hands it from its `test-image` job to the jobs
# that test in a browser (.github/actions/stack), without Playwright's base image in the artifact:
# its ~1 GB came out of the artifact at ~14 MB/s in every shard (~2 min), where the registry
# serves it to a runner in seconds, and the shard pulls it while the rest downloads.
#   dev/test-image.sh slim <tar>  drops the base's layers from a `docker load` tarball (the build's
#                                 type=docker output); its manifest still names them
#   dev/test-image.sh pull        pulls the base (dev/e2e.Dockerfile's BASE), three tries of 10 min
# Then `docker load` of the slim tarball takes a layer the daemon already has from the daemon, not the tarball (both of
# Docker's image stores).
set -euo pipefail
cd "$(dirname "$0")/.."
base=$(sed -n 's/^ARG BASE=//p' dev/e2e.Dockerfile)

case ${1:-} in
  slim)
    tar=$2
    # The base's amd64 layers, by digest, as its registry serves them.
    index=$(docker buildx imagetools inspect --raw "$base")
    manifest=$(jq -r '.manifests[] | select(.platform.os == "linux" and .platform.architecture == "amd64") | .digest' <<< "$index")
    layers=$(docker buildx imagetools inspect --raw "${base%@*}@$manifest" | jq -r '.layers[].digest')
    dir=$(mktemp -d)
    tar -xf "$tar" -C "$dir"
    before=$(du -sm "$dir" | cut -f1)
    n=0
    for d in $layers; do
      f="$dir/blobs/sha256/${d#sha256:}"
      [ -f "$f" ] && rm "$f" && n=$((n + 1))
    done
    tar -C "$dir" -cf "$tar" .
    echo "test image: $n of the base's $(wc -w <<< "$layers") layers dropped, $before MB -> $(du -sm "$dir" | cut -f1) MB"
    rm -rf "$dir"
    ;;
  pull)
    for try in 1 2 3; do
      timeout 600 docker pull -q "$base" && exit 0
      [ "$try" = 3 ] && break
      sleep $((try * 10))
    done
    exit 1
    ;;
  *)
    echo "usage: dev/test-image.sh slim <tar> | pull" >&2
    exit 2
    ;;
esac
