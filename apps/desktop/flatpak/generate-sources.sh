#!/bin/bash
# The packages the offline build needs, as Flatpak sources (url + checksum each), for building from
# source (com.ensydo.app.source.yml; README "From source"). One mode per output, on stdout:
#   generate-sources.sh node [pnpm-lock.yaml] > node-sources.json
#     the npm packages of pnpm-lock.yaml: flatpak-node-generator's pnpm mode. ~3 min: it asks the
#     registry for every package's checksum. Playwright's browsers are left out (tests only);
#     Electron's zip and esbuild's binary come along.
#   generate-sources.sh cargo [crates/Cargo.lock] > cargo-sources.json
#     the crates of crates/Cargo.lock (the Rust kernel's WASM): flatpak-cargo-generator's vendored
#     directory (cargo/vendor) and the cargo/config that redirects crates-io to it.
#   generate-sources.sh wasm-bindgen-cli [crates/Cargo.lock] > wasm-bindgen-cli-sources.json
#     wasm-bindgen-cli at the version the lock pins for wasm-bindgen (shim/build.sh insists on it),
#     built from source too: its .crate (checked against the crates.io index) and the vendored
#     crates of the Cargo.lock it ships with.
# flatpak-builder-tools at a pinned commit, in a throwaway Python container (the lockfile in through
# stdin, the JSON out on stdout: no bind mounts, so it runs from a CI job container too).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mode=${1:?usage: generate-sources.sh node|cargo|wasm-bindgen-cli [lockfile] > sources.json}
case "$mode" in
  node) lock=${2:-$here/../../../pnpm-lock.yaml} ;;
  cargo | wasm-bindgen-cli) lock=${2:-$here/../../../crates/Cargo.lock} ;;
  *) echo "unknown mode $mode" >&2; exit 1 ;;
esac
[ -f "$lock" ] || { echo "no $lock" >&2; exit 1; }
# The cargo modes' container has no git, which the generator needs for git dependencies.
if [ "$mode" != node ] && grep -q '^source = "git+' "$lock"; then
  echo "$lock has a git dependency: install git in the cargo modes below first" >&2
  exit 1
fi
# flatpak-builder-tools master (pnpm mode with pnpm 12's lockfiles).
tools=9d86d336a39b9af38b86f114b6ce5820fe260f91
image=ghcr.io/ensydo/mirror/docker.io/library/python:3.13-slim@sha256:7249d5587b78209a006dc4a3b5340678f84ea729239193aa559962cd8c1fce50
docker run --rm -i -e TOOLS="$tools" -e MODE="$mode" "$image" bash -c '
  set -euo pipefail
  mkdir /w && cd /w
  if [ "$MODE" = node ]; then
    { apt-get -qq update && apt-get -qq install -y --no-install-recommends git ca-certificates; } > /dev/null 2>&1
    pip -q --disable-pip-version-check install --root-user-action=ignore \
      "git+https://github.com/flatpak/flatpak-builder-tools.git@$TOOLS#subdirectory=node" >&2
    cat > pnpm-lock.yaml
    # v11: the store layout of pnpm 11 and 12.
    flatpak-node-generator pnpm pnpm-lock.yaml --pnpm-store-version v11 --no-playwright-browsers \
      -o node-sources.json >&2
    cat node-sources.json
    exit
  fi
  # The cargo generator is a script (its dependencies: cargo/pyproject.toml); no git or apt needed.
  pip -q --disable-pip-version-check install --root-user-action=ignore \
    "aiohttp>=3.9.5,<4" "tomlkit>=0.13.3,<1" >&2
  cat > Cargo.lock
  python - "$MODE" "$TOOLS" <<PY
import hashlib, io, json, subprocess, sys, tarfile, tomllib, urllib.request

mode, tools = sys.argv[1:]


def get(url):
    with urllib.request.urlopen(url, timeout=60) as r:
        return r.read()


def generate(lock, out):
    subprocess.run(["python", "/w/flatpak-cargo-generator.py", lock, "-o", out], check=True, stdout=sys.stderr)
    return json.load(open(out))


# flatpak-builder-tools at the pinned commit: the generator script.
tar = tarfile.open(fileobj=io.BytesIO(get(f"https://github.com/flatpak/flatpak-builder-tools/archive/{tools}.tar.gz")))
member = f"flatpak-builder-tools-{tools}/cargo/flatpak-cargo-generator.py"
open("/w/flatpak-cargo-generator.py", "wb").write(tar.extractfile(member).read())

if mode == "cargo":
    print(json.dumps(generate("/w/Cargo.lock", "/w/out.json"), indent=4))
    sys.exit()

# wasm-bindgen-cli: the version the lock pins for wasm-bindgen.
pins = [p["version"] for p in tomllib.load(open("/w/Cargo.lock", "rb"))["package"] if p["name"] == "wasm-bindgen"]
if len(pins) != 1:
    sys.exit("wasm-bindgen is not pinned once in Cargo.lock")
version = pins[0]
url = f"https://static.crates.io/crates/wasm-bindgen-cli/wasm-bindgen-cli-{version}.crate"
crate = get(url)
sha = hashlib.sha256(crate).hexdigest()
# The sparse index lists every version with its checksum: the download must match it.
index = [json.loads(l) for l in get("https://index.crates.io/wa/sm/wasm-bindgen-cli").decode().splitlines()]
if not any(e["vers"] == version and e["cksum"] == sha for e in index):
    sys.exit(f"wasm-bindgen-cli {version}: the download does not match the crates.io index")
open("/w/cli.lock", "wb").write(
    tarfile.open(fileobj=io.BytesIO(crate)).extractfile(f"wasm-bindgen-cli-{version}/Cargo.lock").read())
# The crate itself first (flatpak-builder strips its top folder), then its dependencies.
src = {"type": "archive", "archive-type": "tar-gzip", "url": url, "sha256": sha}
print(json.dumps([src] + generate("/w/cli.lock", "/w/out.json"), indent=4))
PY' < "$lock"
