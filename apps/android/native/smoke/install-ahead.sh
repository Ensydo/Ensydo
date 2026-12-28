#!/usr/bin/env bash
# Downloads the emulator and its system image while a CI job still starts the server
# (.github/actions/native-server runs it in the background): boot_emulator (lib.sh) waits for it.
# When it fails, the run's own install_emulator still has its three tries.
#   install-ahead.sh <out-dir>      # its log goes there
set -euo pipefail
OUT=${1:?where to put the log}
mkdir -p "$OUT"
# lib.sh wants to know the server and the CLI; the download needs neither.
export SMOKE_CLI=true SMOKE_HOST_SERVER=http://127.0.0.1:8080 SMOKE_APP_SERVER=http://127.0.0.1:8080
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
install_emulator
