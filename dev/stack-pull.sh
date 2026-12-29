#!/bin/bash
# Pulls the images a gate stack takes from a registry (postgres, mailpit: those its compose file
# pins by digest) before it starts, three tries each. Compose pulls them itself, once: a connection
# that broke off made the whole job red (5Pc6Ajlu).
#   dev/stack-pull.sh docker compose -p <project> -f dev/compose.e2e.yaml [-f …]
set -euo pipefail
images=$("$@" config --images | grep '@sha256:' | sort -u) ||
  { echo "stack-pull: no image pinned by digest in: $*" >&2; exit 1; }
for image in $images; do
  for try in 1 2 3; do
    timeout 300 docker pull -q "$image" && continue 2
    echo "pulling $image failed (try $try of 3)" >&2
    [ "$try" = 3 ] || sleep $((try * ${STACK_PULL_WAIT:-10}))
  done
  exit 1
done
