#!/usr/bin/env bash
# Builds the performance guard's scale tests in release and puts their programs into a directory,
# so .github/workflows/perf.yml can run two commits' tests in turns on one machine (perf-run.sh).
# Run in the `crates` directory of the commit to build: `perf-build.sh <directory>`.
set -euo pipefail
out=${1:?usage: perf-build.sh <directory>}
mkdir -p "$out"

build() { # <test> <cargo's arguments...>
  local name=$1 program
  shift
  program=$(cargo test --locked --release "$@" --test "$name" --no-run --message-format=json |
    jq -r --arg name "$name" \
      'select(.reason == "compiler-artifact" and .target.name == $name) | .executable // empty')
  cp "$program" "$out/$name"
}

build view_scale -p ensydo-kernel
build screens_scale -p ensydo-core --features screens
build cold_start -p ensydo-core-uniffi
build memory -p ensydo-core --features screens
