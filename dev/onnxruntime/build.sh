#!/usr/bin/env bash
# Our own minimal ONNX Runtime for Android (README.md): one static library, libonnxruntime.a, that
# the `ort` crate links through ORT_LIB_LOCATION. Built from versions.env's commit, with only the
# kernels of required_operators_and_types.config, without telemetry, and offline: every file CMake
# fetches comes from a local mirror filled from deps.sha256 after its SHA-256 is checked.
#
# usage: dev/onnxruntime/build.sh <work dir> <out dir> [<target>]
# target: an Android ABI of versions.env's ANDROID_ABIS (the first one by default), or `host`: the
# same library for this Linux machine, only for comparing its results with the full library's
# (equivalence.py); never shipped.
# needs: ANDROID_NDK_HOME (versions.env's NDK, checked; for host too, for its llvm-ar), cmake and
# ninja (requirements.txt), git, curl; python3 with requirements.txt. Writes <out>/libonnxruntime.a,
# its SHA-256 and the list of what went into it.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=versions.env
source "$here/versions.env"
work=$(mkdir -p "$1" && cd "$1" && pwd)
out=$(mkdir -p "$2" && cd "$2" && pwd)
ndk=${ANDROID_NDK_HOME:?the NDK of versions.env}
read -ra abis <<<"$ANDROID_ABIS"
target=${3:-${abis[0]}}
[ "$target" = host ] || [[ " ${abis[*]} " == *" $target "* ]] ||
  { echo "target: host or one of $ANDROID_ABIS" >&2; exit 1; }

grep -qx "Pkg.Revision = $NDK_VERSION" "$ndk/source.properties" ||
  { echo "the NDK isn't $NDK_VERSION" >&2; exit 1; }
grep -qx "cmake version $CMAKE_VERSION" <<<"$(cmake --version | head -1)" ||
  { echo "cmake isn't $CMAKE_VERSION" >&2; exit 1; }

# The source, by commit.
src=$work/onnxruntime
rm -rf "$src"
git init -q "$src"
git -C "$src" fetch -q --depth 1 https://github.com/microsoft/onnxruntime.git "$ORT_COMMIT"
git -C "$src" -c advice.detachedHead=false checkout -q FETCH_HEAD
[ "$(git -C "$src" rev-parse HEAD)" = "$ORT_COMMIT" ]

# CMake's downloads, checked, in the mirror it looks in first (cmake/external/onnxruntime_external_deps.cmake).
while read -r name sha url; do
  case $name in '' | \#*) continue ;; esac
  grep -q "^$name;$url;" "$src/cmake/deps.txt" ||
    { echo "$name: deps.txt doesn't name $url" >&2; exit 1; }
  dest=$src/mirror/${url#https://}
  mkdir -p "$(dirname "$dest")"
  curl -sSfL --retry 3 -o "$dest" "$url"
  echo "$sha  $dest" | sha256sum -c --quiet - || { echo "$name: SHA-256 differs" >&2; exit 1; }
done <"$here/deps.sha256"

# The flags. MinSizeRel; static libraries (no --build_shared_lib); only ORT format models
# (--minimal_build); only the model's kernels and types; no traditional ML operators; no
# telemetry; no tests. Warnings don't fail it: 1.31.1's KleidiAI half-precision GEMM has a
# constant only its test hooks use (halfgemm_kleidiai.cpp, -Wunused-const-variable), an error
# once the tests are off. An empty SDK: the C++ build doesn't use it (build.py only wants a path).
mkdir -p "$work/no-sdk"
flags=(
  --build_dir "$work/build" --config MinSizeRel --update --build --parallel
  --cmake_generator Ninja --skip_tests --skip_submodule_sync --skip_pip_install
)
[ "$target" = host ] || flags+=(
  --android --android_abi "$target" --android_api "$ANDROID_API"
  --android_ndk_path "$ndk" --android_sdk_path "$work/no-sdk"
)
flags+=(
  --minimal_build --include_ops_by_config "$here/required_operators_and_types.config"
  --enable_reduced_operator_type_support --disable_ml_ops --no_telemetry
  --cmake_extra_defines onnxruntime_BUILD_UNIT_TESTS=OFF --compile_no_warning_as_error
)
printf '%s\n' "${flags[@]}" >"$out/flags.txt"

# Offline: a proxy nobody listens on, so a download the mirror doesn't have fails the build.
(cd "$src" && env http_proxy=http://127.0.0.1:9 https_proxy=http://127.0.0.1:9 \
  HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 ALL_PROXY=http://127.0.0.1:9 \
  no_proxy= NO_PROXY= python3 tools/ci_build/build.py "${flags[@]}")

# One archive of every static library the build made (the tests' and full protobuf's left out).
build=$work/build/MinSizeRel
mapfile -t libs < <(cd "$build" && find . -name '*.a' -type f |
  grep -Ev '/(googletest|gtest|gmock|google_benchmark)|test|/libprotobuf\.a$|/libprotoc\.a$' | LC_ALL=C sort)
[ "${#libs[@]}" -gt 0 ] || { echo "no libraries built" >&2; exit 1; }
printf '%s\n' "${libs[@]}" >"$out/libs.txt"
ar=$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-ar
rm -f "$out/libonnxruntime.a"
{
  echo "create $out/libonnxruntime.a"
  for l in "${libs[@]}"; do echo "addlib $build/${l#./}"; done
  echo save
  echo end
} | "$ar" -M
"$here/check-no-telemetry.sh" "$out/libonnxruntime.a"
# The C API's headers, for a program that links it directly (equivalence.py's embed.c).
mkdir -p "$out/include"
cp "$src"/include/onnxruntime/core/session/*.h "$out/include/"
(cd "$out" && sha256sum libonnxruntime.a >libonnxruntime.a.sha256 && cat libonnxruntime.a.sha256)
ls -l "$out/libonnxruntime.a"
