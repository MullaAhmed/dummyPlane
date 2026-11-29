#!/bin/sh
# dummyPlane installer for macOS on Apple Silicon. Needs nothing but what macOS ships.
#
#   curl -fsSL https://mullaahmed.github.io/dummyPlane/install.sh | sh
#
# What it does: asks GitHub for the latest dummyPlane release, downloads its
# dummyPlane_<version>_aarch64.app.tar.gz to a temporary folder, compares its SHA-256
# with the checksum GitHub records for that file, and stops if they differ. Then it puts
# dummyPlane.app in /Applications (or ~/Applications when that is not writable), removes
# the quarantine mark and opens it. It checks that checksum only; `npx dummyplane` also
# checks the update signature.
#
# Optional, set before running:
#   DUMMYPLANE_DRY_RUN=1                   download and check only; install nothing
#   DUMMYPLANE_PLATFORM=darwin-aarch64     with the dry run only: check the macOS file from another system

set -eu

REPO=MullaAhmed/dummyPlane

die() { echo "dummyplane: $*" >&2; exit 1; }

main() {
  case ${DUMMYPLANE_DRY_RUN:-} in 1) dry=1 ;; *) dry= ;; esac
  if [ -n "${DUMMYPLANE_PLATFORM:-}" ]; then
    [ -n "$dry" ] || die "DUMMYPLANE_PLATFORM only works together with DUMMYPLANE_DRY_RUN=1."
    [ "$DUMMYPLANE_PLATFORM" = darwin-aarch64 ] || die "Unknown platform $DUMMYPLANE_PLATFORM. Use darwin-aarch64."
  else
    [ "$(uname -s)" = Darwin ] || die "This installer is for macOS. For Windows: irm https://mullaahmed.github.io/dummyPlane/install.ps1 | iex"
    [ "$(uname -m)" = arm64 ] || [ "$(sysctl -in hw.optional.arm64 2>/dev/null)" = 1 ] ||
      die "dummyPlane has no installer for Intel Macs yet. Build it from source: https://github.com/$REPO#build-from-source"
  fi

  # The API answers with one long line, so cut it at the commas: one `"key":"value"` per line.
  # An asset lists its name, digest and browser_download_url; print the first .app.tar.gz that has all three.
  found=$(curl -fsSL -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$REPO/releases/latest" |
    tr ',' '\n' |
    awk -F'"' '
      $2 == "name"                 { name = $4; digest = ""; url = "" }
      $2 == "digest"               { digest = $4 }
      $2 == "browser_download_url" { url = $4 }
      name ~ /^dummyPlane_.*_aarch64\.app\.tar\.gz$/ && digest != "" && url != "" { print name, digest, url; exit }
    ') || die "Could not read the latest release from GitHub."
  [ -n "$found" ] || die "Found no macOS file with a SHA-256 in the latest release. Nothing was installed."
  set -- $found
  name=$1 expected=${2#sha256:} url=$3
  echo "Downloading $name"

  dir=$(mktemp -d "${TMPDIR:-/tmp}/dummyplane.XXXXXX")
  [ -n "$dry" ] || trap 'rm -rf "$dir"' EXIT
  curl -fL --progress-bar -o "$dir/$name" "$url" || die "The download failed."

  actual=$(shasum -a 256 "$dir/$name" | awk '{ print $1 }')
  [ "$actual" = "$expected" ] || { rm -rf "$dir"; die "The download does not match the SHA-256 GitHub records ($actual, not $expected). Nothing was installed and the download is deleted."; }
  echo "SHA-256 matches the one GitHub records: $actual"

  if [ -n "$dry" ]; then
    echo "Verified file: $dir/$name"
    echo "Dry run: nothing was installed or started."
    return
  fi

  tar -xzf "$dir/$name" -C "$dir"
  [ -d "$dir/dummyPlane.app" ] || die "dummyPlane.app is not in the download."
  apps=/Applications
  [ -w "$apps" ] || { apps=$HOME/Applications; mkdir -p "$apps"; }
  rm -rf "$apps/.dummyPlane.app.new"   # ditto merges into a folder that is already there
  ditto "$dir/dummyPlane.app" "$apps/.dummyPlane.app.new"   # ditto keeps symlinks and the code signature
  rm -rf "$apps/dummyPlane.app"
  mv "$apps/.dummyPlane.app.new" "$apps/dummyPlane.app"
  xattr -dr com.apple.quarantine "$apps/dummyPlane.app" 2>/dev/null || true
  open "$apps/dummyPlane.app"
  echo "Installed $apps/dummyPlane.app and opened it."
}

main "$@"
