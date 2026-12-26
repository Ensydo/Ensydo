# Our ONNX Runtime for Android (provenance)

Search by meaning on the native Android app (rOhEQvBu) runs the web's embedding model
(Granite Embedding 97M multilingual r2, int8; `apps/web/src/lib/meaning/model.ts`) on ONNX Runtime,
linked statically into the Rust core (`libensydo_core.so`) by the `ort` crate through
`ORT_LIB_LOCATION`. **Only this build may ship**: not pyke's prebuilt libraries (`ort`'s download),
not Microsoft's AAR. Official builds since 1.30 have Microsoft's telemetry (the 1DS SDK, which sends
to `*.events.data.microsoft.com`) on by default, Android included.

## What it is

- **Source:** [microsoft/onnxruntime](https://github.com/microsoft/onnxruntime), tag `v1.31.1`,
  commit `6af1a932e2286d5c58166085d24c68783033edee` (`versions.env`; `build.sh` fetches the commit
  and checks it). No submodules (`--skip_submodule_sync`).
- **Licence:** MIT (ONNX Runtime). What it compiles in, all fetched by its CMake from
  `cmake/deps.txt`: Abseil (Apache-2.0), protobuf-lite (BSD-3-Clause), ONNX (Apache-2.0), RE2
  (BSD-3-Clause), FlatBuffers (Apache-2.0), cpuinfo (BSD-2-Clause), KleidiAI (Apache-2.0),
  Eigen (MPL-2.0), SafeInt (MIT), GSL (MIT), nlohmann/json (MIT), date (MIT), Boost.MP11 (BSL-1.0).
  All compatible with AGPL-3.0-only; the app's third-party notices list them from here.
- **Downloads, pinned by SHA-256:** `deps.txt` pins by SHA-1 only, so `deps.sha256` holds our own
  SHA-256 of each file it may fetch. `build.sh` downloads them into ONNX Runtime's local mirror
  (`mirror/`, which its CMake looks in first), checks each, and then builds with the network shut
  (a dead proxy): a download that isn't in the list fails the build. The NDK zip (`NDK_SHA256`), the
  model (`MODEL_SHA256`) and the Python tools (`requirements.txt`, `pip --require-hashes`: the
  converter, CMake 3.31.6, Ninja) are pinned the same way.
- **Toolchain:** Android NDK r28 (28.0.13004108, the NDK ONNX Runtime's own CI uses), CMake 3.31.6,
  Ninja 1.13.0, on GitHub's `ubuntu-24.04` runner.
- **Flags** (`build.sh`; the run writes them to `flags.txt` next to the library):
  `--config MinSizeRel --android --android_abi <abi> --android_api 24 --minimal_build
--include_ops_by_config required_operators_and_types.config --enable_reduced_operator_type_support
--disable_ml_ops --no_telemetry --skip_tests --cmake_extra_defines onnxruntime_BUILD_UNIT_TESTS=OFF --compile_no_warning_as_error`,
  static libraries (no `--build_shared_lib`), no execution provider but the CPU one (no NNAPI,
  XNNPACK, WebGPU). A minimal build also turns RTTI off. `build.sh` merges the static libraries it
  makes into one `libonnxruntime.a` (llvm-ar, deterministic). Warnings don't fail the build
  (`--compile_no_warning_as_error`, CMake's `--compile-no-warning-as-error`, for ONNX Runtime's own
  targets and what it compiles in): 1.31.1 doesn't build for arm64 otherwise (an unused constant in
  KleidiAI's half-precision GEMM, `halfgemm_kleidiai.cpp`, once the tests are off).
- **ABIs:** `arm64-v8a`, `x86_64` (the emulator) and `armeabi-v7a` (`ANDROID_ABIS`), one library
  each.
- **No telemetry:** `--no_telemetry`, and `check-no-telemetry.sh` fails the build if the library has
  the 1DS SDK's symbols, its collector hosts, or the curl, TLS and SQLite code it brings (exit 1;
  exit 2 when it can't read a file, never "no telemetry"). The workflow also runs it on the
  official 1.31.1 AAR, where it must find the SDK's own symbols (it does: 167 of them, and
  `mobile.events.data.microsoft.com`). On the app's Rust core it runs with `--app`, which leaves out
  `sqlite3_open` (the core's own SQLite, rusqlite) and looks for everything else.

## The model is ours too

A minimal build reads only ORT format models (`.ort`), so the app ships a converted model, not the
web's `.onnx`. `model.sh` makes it: it downloads the web's file from where IBM publishes it, checks
its SHA-256, converts it with ONNX Runtime 1.31.1's converter (Fixed optimizations for ARM, operator
types recorded), and checks the result. The converted model has no external data and no custom
operators (`ort-model-check.py` fails otherwise).

- `MODEL_ORT_SIZE`: 98,386,744 bytes.
- The converter writes one table (the kernel type table, ~3 KB at the start) in an order that
  depends on memory addresses, so the plain SHA-256 differs between conversions while everything
  else is the same. `MODEL_ORT_DIGEST` is the canonical digest (`ort-model-check.py`: that table's
  entries sorted, the rest as is), the same for every conversion. The file the app downloads is one
  conversion, named by its plain SHA-256 like the web's model files; that SHA-256 goes into the
  app's model list when it's published.
- Its operators (`required_operators_and_types.config`; `model.sh` checks the conversion's against it):
  ONNX `Abs Add Cast Concat Cos DequantizeLinear Div DynamicQuantizeLinear Equal Expand Gather
LayerNormalization LessOrEqual Mul Neg Range Reshape Shape Sin Slice Softmax Split Sqrt Squeeze
Sub Transpose Unsqueeze Where`, and ONNX Runtime's own `DynamicQuantizeMatMul QuickGelu` (fused
  by the conversion), each only for the types the model uses.

## Same results as the full library

A reduced build can drop an operator or a type without failing to build. `equivalence.py` embeds a
fixed set of tasks and queries in English, German, French and Spanish (`equivalence.json`) twice:
with the full library (the `onnxruntime` wheel) from the web's `.onnx`, and with our minimal build
(`build.sh host`, the same flags for Linux x86_64, linked into `embed.c`) from the `.ort`. It fails
unless each vector's cosine to its twin is at least 0.999 and every query ranks its top 5 the same.
In run 51942437680: 42 vectors, max abs diff 8.4e-08, cosine 1.000000, all 12 queries' top 5 the
same. (On x86_64: the arm64 kernels themselves are only checked by running the app.)

## How it's built and reaches the app

`.github/workflows/onnxruntime.yml` runs `model.sh`, `build.sh` for each ABI (arm64-v8a twice, on
two runners) and the equivalence check on a pull request that changes something here, or by hand.
It's no part of CI's gate: the library takes about half an hour to build. The library and the
model are the run's artifacts.

- **Reproducible, and checked against what's committed:** every build so far made the same bytes
  for each ABI (runs 51942437680 and 51946128810, arm64-v8a twice in each). `libs.sha256` holds
  each ABI's SHA-256 and size, and the workflow's compare job fails when the two arm64-v8a copies
  differ or when any ABI's library isn't the one listed (`check-lib.sh`). A change that moves the
  bytes (a new version, other flags) updates `libs.sha256` in the same commit, after review.
- **Size** (the Rust core `libensydo_core_uniffi.so`, release, stripped, API 24; bytes):

  | ABI         | without meaning | + tokenizer, `ort` (no library) | + our library | + pyke's prebuilt |
  | ----------- | --------------: | ------------------------------: | ------------: | ----------------: |
  | arm64-v8a   |      23,671,336 |                      24,774,120 |    27,659,472 |        45,544,016 |
  | x86_64      |      26,386,160 |                      27,586,992 |    30,278,936 |        50,481,816 |
  | armeabi-v7a |      15,939,884 |                      16,785,884 |    18,347,388 |                 – |

  Our library itself adds 2.9 MB on arm64-v8a (pyke's full one 20.8 MB); search by meaning in all
  4.0 MB. The model (98 MB `.ort`) is downloaded, not in the APK.

**Release plan.** Nothing a pull request's run made reaches the signed build: no artifact of a
pull request's run (this workflow's included) and no cache a pull request could have written. The
release workflow builds the libraries itself, in its own job, from this directory at the commit it
releases, with no cache; `crates/dev/core-android.sh` then links a library only after
`check-lib.sh` passed for its ABI, so the bytes it signs are the ones `libs.sha256` names, and a
library that differs stops the build. A cache, if one is ever wanted, is keyed by
`hashFiles('dev/onnxruntime/**')` (commit, flags, toolchain, hash lists), saved only on main, and
never restored by the release workflow.

## Security fixes

`cargo deny` and `pnpm audit` don't see this library or what it compiles in. A weekly check does:
`.github/workflows/onnxruntime-advisories.yml` (Mondays, and every run by hand; not part of the
nightly, and it holds no release) runs `advisories.py` on GitHub's advisory database (the Python
wheel's and the Android AAR's package names), microsoft/onnxruntime's own published advisories and
OSV. It goes red with one line naming the advisory when one covers `ORT_TAG`, and names one of
microsoft/onnxruntime's own that gives no package or no version range in that line too, to be
looked at rather than skipped; once someone has looked and ruled it out, its id goes in
`advisories-reviewed.json` with why, and it isn't named again (that list never hides one whose
range covers `ORT_TAG`). Their text is printed on one line, so nothing in it can start a workflow
command of its own. It goes red with a different line, naming the source, when a source
didn't answer: that's "not checked", so run it again. It only warns, in the run's summary, when a
newer release is out that fixes nothing known. Its self-test (`advisories.py --self-test`, the
fixtures in `advisories-test/`) runs first, and alone on a pull request that changes the check. A
red one: move `versions.env` (and `deps.sha256`, `requirements.txt`, `libs.sha256`) to the fixed
release. It doesn't cover what ONNX Runtime compiles in (protobuf, Abseil, RE2): their advisories
reach us through ONNX Runtime's releases. The model is our own, hash-checked file, which keeps the
parser's exposure to untrusted input small.
