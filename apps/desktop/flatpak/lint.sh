#!/bin/bash
# Flathub's linter (flatpak-builder-lint, from org.flatpak.Builder as Flathub's docs run it) on the
# from-source manifest and a bundle of it (README "Flathub"):
#   apps/desktop/flatpak/build.sh --from-source 1.2.3   # writes out/source/ (the manifest) too
#   apps/desktop/flatpak/lint.sh out/ensydo-1.2.3-x86_64.flatpak
# Fails on any error but the ones only the Flathub submission can fix (ALLOWED below). In a
# container like build.sh, files in through tar on stdin; org.flatpak.Builder stays in the
# ensydo-flatpak volume.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
bundle=$(realpath "${1:?the bundle (build.sh --from-source)}")
source=$here/out/source
[ -f "$source/com.ensydo.app.yml" ] || { echo "no $source: build.sh --from-source first" >&2; exit 1; }
# Errors only the Flathub submission settles (README "Flathub", open items):
# - metainfo-missing-screenshots, appstream-screenshots-not-mirrored-in-ostree: screenshots come
#   with the submission (pnpm screenshots; Flathub's build mirrors them).
ALLOWED='metainfo-missing-screenshots appstream-screenshots-not-mirrored-in-ostree'
image=ghcr.io/ensydo/mirror/docker.io/library/fedora:44@sha256:15da97ed9aa94dd3d92c3925eb89520f6c80e07ea7ee24cba848d1f8b6912b3e
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp "$source"/* "$stage/"
cp "$bundle" "$stage/app.flatpak"
tar -C "$stage" -c . |
  docker run --rm -i --privileged -v ensydo-flatpak:/root/.local/share/flatpak -e ALLOWED="$ALLOWED" \
    "$image" bash -c '
    set -euo pipefail
    # A mirror that hangs gets 4 minutes, then one more try, and the log says which one it was.
    get() {
      echo "== getting $1"; shift
      timeout 240 "$@" > /tmp/get.log 2>&1 && return
      echo "failed or hung (exit $?), once more:"; tail -n 5 /tmp/get.log
      timeout 240 "$@" > /tmp/get.log 2>&1 && return
      echo "failed again (exit $?):"; tail -n 20 /tmp/get.log
      return 1
    }
    get "flatpak, ostree and jq (dnf)" dnf -y install flatpak ostree jq
    get "the Flathub remote" flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
    get "org.flatpak.Builder (Flathub)" flatpak install --user -y --noninteractive flathub org.flatpak.Builder
    mkdir /w && cd /w && tar --no-same-owner -x
    ostree init --mode=archive-z2 --repo=repo
    flatpak build-import-bundle repo app.flatpak > /dev/null
    lint() { flatpak run --command=flatpak-builder-lint org.flatpak.Builder "$@"; }
    status=0
    for what in "manifest com.ensydo.app.yml" "repo repo"; do
      # Exit 0 and no output: clean. Exit 1 with its JSON report: findings. Anything else (a crash,
      # no org.flatpak.Builder) is red.
      out=$(lint $what) && rc=0 || rc=$?
      echo "== flatpak-builder-lint $what (exit $rc)"
      echo "${out:-no findings}"
      [ "$rc$out" = 0 ] && continue
      jq -e .message <<< "$out" > /dev/null 2>&1 || { echo "  ERROR: no report"; status=1; continue; }
      for e in $(jq -r ".errors[]? // empty" <<< "$out"); do
        case " $ALLOWED " in *" $e "*) echo "  allowed: $e" ;; *) echo "  ERROR: $e"; status=1 ;; esac
      done
    done
    exit $status'
