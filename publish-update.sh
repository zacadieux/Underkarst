#!/bin/sh
# Publish a version of Underkarst to the Cadieux Creations launcher.
#   ./publish-update.sh 1.0.1 "What changed in this version"
# Packs app/ for the browser, builds the Ubuntu and Windows programs, puts those on the
# "builds" branch (one commit, replaced every time, so this repo stays small) and writes
# update/latest.json. Commit and push main afterwards; launchers pick it up within about
# 30 minutes, or right away with Check for updates.
set -e
[ $# -ge 1 ] || { echo "usage: $0 <version> [notes]"; exit 1; }
cd "$(dirname "$0")"
ver=$1
notes=$(printf '%s' "${2:-}" | sed 's/\\/\\\\/g; s/"/\\"/g')
name="underkarst-$ver.zip"; deb="underkarst_${ver}_amd64.deb"; win="Underkarst-$ver-windows.zip"
mkdir -p update
rm -f update/underkarst-*.zip
(cd app && zip -qrX "../update/$name" . -x '.*')
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
desktop/build.sh "$ver" "$out/files"
sha() { sha256sum "$1" | cut -d' ' -f1; }
build=$(echo "$ver" | awk -F. '{printf "%d%02d%02d", $1, $2, $3}')
base="https://raw.githubusercontent.com/zacadieux/Underkarst/builds"
cat > update/latest.json <<JSON
{
 "build": $build,
 "version": "$ver",
 "notes": "$notes",
 "web": { "file": "$name", "sha256": "$(sha "update/$name")" },
 "windows": { "file": "$win", "url": "$base/$win", "sha256": "$(sha "$out/files/$win")", "exec": "Underkarst/Underkarst.exe" },
 "linuxSystem": { "file": "$deb", "url": "$base/$deb", "sha256": "$(sha "$out/files/$deb")", "exec": "/usr/bin/underkarst" }
}
JSON
# the builds branch: a fresh single commit holding only these two files
export GIT_INDEX_FILE="$out/index"
printf 'Ubuntu and Windows builds of Underkarst %s, made by publish-update.sh. The game itself is on the main branch.\n' "$ver" > "$out/files/README.md"
git --work-tree="$out/files" add -A
tree=$(git write-tree); unset GIT_INDEX_FILE
who=${GIT_WHO:-"Zac Cadieux <zacadieux@users.noreply.github.com>"}; n=${who% <*}; e=${who#*<}; e=${e%>}
c=$(GIT_AUTHOR_NAME="$n" GIT_AUTHOR_EMAIL="$e" GIT_COMMITTER_NAME="$n" GIT_COMMITTER_EMAIL="$e" git commit-tree "$tree" -m "Underkarst $ver builds

Co-Authored-By: Claude <noreply@anthropic.com>")
git push --force origin "$c:refs/heads/builds"
echo "Wrote update/$name and update/latest.json, and pushed the desktop builds."
echo "Now: git add -A && git commit -m \"Underkarst $ver\" && git push"
