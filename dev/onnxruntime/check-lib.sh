#!/usr/bin/env bash
# Is this our ONNX Runtime for the ABI? Checks a libonnxruntime.a against libs.sha256 (size and
# SHA-256), so the app links only the bytes reviewed here, never a cache's or another run's.
#
# usage: dev/onnxruntime/check-lib.sh <abi> <libonnxruntime.a>
# Exit status: 0 it is; 1 it isn't; 2 no such ABI in the list, or the file can't be read.
set -euo pipefail
[ $# = 2 ] || { echo "usage: check-lib.sh <abi> <libonnxruntime.a>" >&2; exit 2; }
abi=$1 lib=$2
here=$(cd "$(dirname "$0")" && pwd)
want_sha='' want_size=''
while read -r a sha size; do
  case $a in '' | \#*) continue ;; esac
  if [ "$a" = "$abi" ]; then want_sha=$sha want_size=$size; fi
done <"$here/libs.sha256"
[ -n "$want_sha" ] || { echo "$abi: not in dev/onnxruntime/libs.sha256" >&2; exit 2; }
[ -f "$lib" ] && [ -r "$lib" ] || { echo "$lib: can't read it" >&2; exit 2; }
size=$(stat -c %s "$lib")
sha=$(sha256sum "$lib") || { echo "$lib: can't read it" >&2; exit 2; }
sha=${sha%% *}
if [ "$size" != "$want_size" ] || [ "$sha" != "$want_sha" ]; then
  echo "$lib is not our ONNX Runtime for $abi: $size bytes, SHA-256 $sha;" \
    "dev/onnxruntime/libs.sha256 has $want_size bytes, $want_sha" >&2
  exit 1
fi
echo "$lib: our ONNX Runtime for $abi"
