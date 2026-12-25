#!/usr/bin/env bash
# scripts/release.sh <out-dir> [commit]
#
# Builds the release files of Ronin Audio from one commit (default HEAD), in a fresh clone, so that
# nothing uncommitted can leak in:
#
#   ronin-audio-<version>.tgz                npm package: CLI, library with types, built web tool, presets
#                                            (npm pack, which runs "npm run build" through "prepack")
#   ronin-audio-godot-addon-<version>.zip    the Godot runtime only, as addons/ronin_audio/ (MIT)
#   ronin-audio-<version>-source.zip         the whole repository at that commit
#   LICENSE                                  Apache-2.0: core, CLI, web tool
#   LICENSE-godot-addon                      MIT: the addon (also inside its zip)
#   THIRD_PARTY_NOTICES.md
#   SHA256SUMS.txt                           SHA-256 of the six files above
#
# The tarball and the addon zip are reproducible: npm pack fixes every timestamp, and the addon zip
# takes the date of the last commit that changed the addon. Both zips hold the files exactly as committed
# (LF line endings) whatever the builder's core.autocrlf: an archive of a subfolder does not see the
# root .gitattributes, so without "-c core.autocrlf=false" Git for Windows would write CRLF into the
# addon zip. A commit that changes neither the packaged files nor the addon gives byte-identical
# files. The source zip changes with every commit.
#
# The clone is made in scratch/ (git-ignored) and deleted at the end. Existing files in <out-dir> with
# the same names are overwritten; nothing else there is touched. Needs git, Node 22.18 or newer, npm.
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "usage: bash scripts/release.sh <out-dir> [commit]" >&2
  exit 2
fi

repo="$(git rev-parse --show-toplevel)"
commit="$(git -C "$repo" rev-parse --verify "${2:-HEAD}^{commit}")"
mkdir -p "$1"
out="$(cd "$1" && pwd)"
work="$repo/scratch/release-build"

rm -rf "$work"
git clone -q --no-checkout "$repo" "$work"
git -C "$work" checkout -q "$commit"
version="$(cd "$work" && node -p "require('./package.json').version")"
echo "ronin-audio $version from $commit"

echo "== npm ci"
(cd "$work" && npm ci --no-audit --no-fund)
echo "== npm pack (prepack runs npm run build)"
(cd "$work" && npm pack --silent)
cp "$work/ronin-audio-$version.tgz" "$out/"

echo "== git archive"
addon_date="$(git -C "$work" log -1 --format=%cI "$commit" -- godot/addons/ronin_audio)"
git -C "$work" -c core.autocrlf=false archive --format=zip --prefix=addons/ronin_audio/ --mtime="$addon_date" \
  -o "$out/ronin-audio-godot-addon-$version.zip" "$commit:godot/addons/ronin_audio"
git -C "$work" -c core.autocrlf=false archive --format=zip --prefix="ronin-audio-$version/" \
  -o "$out/ronin-audio-$version-source.zip" "$commit"
git -C "$work" show "$commit:LICENSE" > "$out/LICENSE"
git -C "$work" show "$commit:godot/addons/ronin_audio/LICENSE" > "$out/LICENSE-godot-addon"
git -C "$work" show "$commit:THIRD_PARTY_NOTICES.md" > "$out/THIRD_PARTY_NOTICES.md"

(cd "$out" && sha256sum "ronin-audio-$version.tgz" "ronin-audio-godot-addon-$version.zip" \
  "ronin-audio-$version-source.zip" LICENSE LICENSE-godot-addon THIRD_PARTY_NOTICES.md > SHA256SUMS.txt)
rm -rf "$work"

echo "== done: $out"
cat "$out/SHA256SUMS.txt"
