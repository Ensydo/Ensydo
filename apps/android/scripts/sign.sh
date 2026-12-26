#!/usr/bin/env bash
# Signs the release's Android files: release.yml's `android-sign` job, which holds the keys and
# runs nothing else (no pnpm install, no Gradle). The `android` job builds them unsigned
# (ENSYDO_ALLOW_UNSIGNED=1), so a dependency of the build never sees a key.
#
#   sign.sh <unsigned dir> <out dir>
#
# - *.apk: zipalign (16 KB pages for native libraries, as the Android Gradle plugin does), then
#   apksigner with the app signing key (alias `ensydo`), then apksigner verify: the only signer
#   must be the certificate APK_CERT_SHA256. Android installs an update only with the certificate
#   of the app that's there, so an APK of another key would reach nobody's phone.
# - *.aab: jarsigner with the upload key (alias `upload`), as Google Play wants; without the
#   upload key's secrets the bundles are left out (no AAB, as before the split).
# - anything else (the R8 mappings) is copied as it is.
#
# Env: APK_KEYSTORE_B64, APK_KEYSTORE_PASSWORD, APK_CERT_SHA256 (64 hex digits, public) (required); UPLOAD_KEYSTORE_B64,
# UPLOAD_KEYSTORE_PASSWORD (optional). The keystores are decoded into a private temp dir that is
# removed on exit. zipalign and apksigner come from BUILD_TOOLS (a build-tools dir) or PATH.
set -euo pipefail

in=${1:?usage: sign.sh <unsigned dir> <out dir>}
out=${2:?usage: sign.sh <unsigned dir> <out dir>}
tools=${BUILD_TOOLS:+$BUILD_TOOLS/}

if [ -z "${APK_KEYSTORE_B64:-}" ] || [ -z "${APK_KEYSTORE_PASSWORD:-}" ]; then
  echo "no Android signing secrets" >&2
  exit 1
fi

if ! [[ "${APK_CERT_SHA256:-}" =~ ^[0-9a-f]{64}$ ]]; then
  echo "APK_CERT_SHA256 isn't a certificate's SHA-256 (64 hex digits, lower case)" >&2
  exit 1
fi

umask 077
keys=$(mktemp -d)
trap 'rm -rf "$keys"' EXIT
printf '%s' "$APK_KEYSTORE_B64" | base64 -d > "$keys/release.jks"
upload=
if [ -n "${UPLOAD_KEYSTORE_B64:-}" ] && [ -n "${UPLOAD_KEYSTORE_PASSWORD:-}" ]; then
  printf '%s' "$UPLOAD_KEYSTORE_B64" | base64 -d > "$keys/upload.jks"
  upload=1
fi
umask 022
mkdir -p "$out"

shopt -s nullglob
files=("$in"/*)
[ ${#files[@]} -gt 0 ] || { echo "nothing to sign in $in" >&2; exit 1; }
for f in "${files[@]}"; do
  name=$(basename "$f")
  case "$name" in
    *.apk)
      "${tools}zipalign" -P 16 -f 4 "$f" "$keys/aligned.apk"
      "${tools}apksigner" sign --ks "$keys/release.jks" --ks-key-alias ensydo \
        --ks-pass env:APK_KEYSTORE_PASSWORD --key-pass env:APK_KEYSTORE_PASSWORD \
        --out "$out/$name" "$keys/aligned.apk"
      rm -f "$keys/aligned.apk" "$out/$name.idsig"
      certs=$("${tools}apksigner" verify --print-certs "$out/$name")
      signers=$(sed -n 's/^.*certificate SHA-256 digest: //p' <<< "$certs" | sort -u | paste -sd ' ' -)
      if [ "$signers" != "$APK_CERT_SHA256" ]; then
        rm -f "$out/$name"
        echo "$name is signed by ${signers:-nobody}, not by $APK_CERT_SHA256" >&2
        exit 1
      fi
      echo "signed $name ($signers)"
      ;;
    *.aab)
      if [ -z "$upload" ]; then
        echo "no upload key secrets: no $name"
        continue
      fi
      jarsigner -keystore "$keys/upload.jks" -storepass:env UPLOAD_KEYSTORE_PASSWORD \
        -keypass:env UPLOAD_KEYSTORE_PASSWORD -signedjar "$out/$name" "$f" upload >/dev/null
      verified=$(jarsigner -verify "$out/$name")
      grep -q '^jar verified\.' <<< "$verified" || { echo "$verified" >&2; exit 1; }
      echo "signed $name"
      ;;
    *) cp "$f" "$out/$name" ;;
  esac
done
