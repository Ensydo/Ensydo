#!/usr/bin/env bash
# The model in ONNX Runtime's ORT format, which a minimal build reads (README.md), and the list of
# operators it needs. Downloads the web's model, checks its SHA-256, converts it with the tools of
# requirements.txt (Fixed optimizations for ARM, operator types recorded), then checks the result:
# its exact size, its canonical digest (ort-model-check.py: no external data, no custom operators)
# and that its operators are required_operators_and_types.config's.
#
# usage: dev/onnxruntime/model.sh <out dir>    (python3: the one requirements.txt went into)
# writes <out>/granite.ort and <out>/required_operators_and_types.config
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=versions.env
source "$here/versions.env"
out=$1
mkdir -p "$out/onnx"
python=$(command -v python3)

curl -sSfL --retry 3 -o "$out/onnx/granite.onnx" "$MODEL_URL"
echo "$MODEL_SHA256  $out/onnx/granite.onnx" | sha256sum -c -

"$python" -I -m onnxruntime.tools.convert_onnx_models_to_ort --optimization_style Fixed \
  --enable_type_reduction --target_platform arm --output_dir "$out/ort" "$out/onnx/granite.onnx"
mv "$out/ort/granite.ort" "$out/granite.ort"
mv "$out/ort/granite.required_operators_and_types.config" "$out/required_operators_and_types.config"

size=$(stat -c %s "$out/granite.ort")
digest=$("$python" -I "$here/ort-model-check.py" "$out/granite.ort")
echo "granite.ort: $size bytes, SHA-256 $(sha256sum "$out/granite.ort" | cut -c1-64), canonical digest $digest"
[ "$size" = "$MODEL_ORT_SIZE" ] || { echo "size $size, expected $MODEL_ORT_SIZE" >&2; exit 1; }
[ "$digest" = "$MODEL_ORT_DIGEST" ] || { echo "canonical digest differs, expected $MODEL_ORT_DIGEST" >&2; exit 1; }
diff <(grep -v '^#' "$here/required_operators_and_types.config") \
  <(grep -v '^#' "$out/required_operators_and_types.config") ||
  { echo "the model's operators aren't required_operators_and_types.config's" >&2; exit 1; }
echo "the model and its operators are as committed"
