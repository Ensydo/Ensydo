#!/usr/bin/env bash
# Fails when a library (an .a or an .so) has ONNX Runtime's telemetry in it: Microsoft's 1DS SDK
# (cpp_client_telemetry, whose namespace is Microsoft::Applications::Events), its collector hosts,
# or the HTTP, TLS and storage libraries it brings along. Official builds since 1.30 have it on by
# default on Android; ours is built with --no_telemetry (README.md).
#
# usage: dev/onnxruntime/check-no-telemetry.sh <library>...
set -euo pipefail
patterns=(
  'Microsoft12Applications6Events' # the 1DS SDK's symbols, mangled
  'Microsoft::Applications::Events'
  'events.data.microsoft.com' # its collector hosts (mobile.events.data…, …)
  'ILogManager'
  'curl_easy_' # libcurl, which it sends with
  'mbedtls_ssl_'
  'sqlite3_open' # its offline event store
)
rc=0
for lib in "$@"; do
  found=0
  for p in "${patterns[@]}"; do
    n=$( (grep -a -o -F -- "$p" "$lib" || true) | wc -l)
    if [ "$n" -gt 0 ]; then
      echo "$lib: $n × $p" >&2
      found=1
      rc=1
    fi
  done
  [ "$found" = 1 ] || echo "$lib: no telemetry"
done
exit "$rc"
