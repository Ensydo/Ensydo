#!/usr/bin/env bash
# Fails when a library (an .a or an .so) has ONNX Runtime's telemetry in it: Microsoft's 1DS SDK
# (cpp_client_telemetry, whose namespace is Microsoft::Applications::Events), its collector hosts,
# or the HTTP, TLS and storage libraries it brings along. Official builds since 1.30 have it on by
# default on Android; ours is built with --no_telemetry (README.md).
#
# usage: dev/onnxruntime/check-no-telemetry.sh [--app] <library>...
# --app: the libraries are the app's Rust core (libensydo_core_uniffi.so), which has SQLite of its
# own (rusqlite), so sqlite3_open isn't looked for there; every other pattern is.
# Exit status: 0 none found; 1 found (each hit on stderr as "<library>: <count> × <pattern>");
# 2 a library can't be read, or grep failed.
set -euo pipefail
app=0
if [ "${1:-}" = --app ]; then
  app=1
  shift
fi
[ $# -gt 0 ] || { echo "usage: check-no-telemetry.sh [--app] <library>..." >&2; exit 2; }
patterns=(
  'Microsoft12Applications6Events' # the 1DS SDK's symbols, mangled
  'Microsoft::Applications::Events'
  'events.data.microsoft.com' # its collector hosts (mobile.events.data…, …)
  'ILogManager'
  'curl_easy_' # libcurl, which it sends with
  'mbedtls_ssl_'
)
[ "$app" = 1 ] || patterns+=('sqlite3_open') # its offline event store
rc=0
for lib in "$@"; do
  if [ ! -f "$lib" ] || [ ! -r "$lib" ]; then
    echo "$lib: can't read it" >&2
    exit 2
  fi
  found=0
  for p in "${patterns[@]}"; do
    # grep's 1 is "no match"; anything else (2: a read error) stops the check.
    s=0
    hits=$(grep -a -o -F -- "$p" "$lib") || s=$?
    case $s in
      0)
        echo "$lib: $(wc -l <<<"$hits") × $p" >&2
        found=1
        rc=1
        ;;
      1) ;;
      *)
        echo "$lib: grep failed ($s)" >&2
        exit 2
        ;;
    esac
  done
  [ "$found" = 1 ] || echo "$lib: no telemetry"
done
exit "$rc"
