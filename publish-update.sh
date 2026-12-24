#!/bin/sh
# Publish a version of Underkarst to the Cadieux Creations launcher.
#   ./publish-update.sh 1.0.1 "What changed in this version"
# Packs app/ into update/underkarst-<version>.zip and writes
# update/latest.json. Commit and push afterwards; launchers pick it up within
# about 30 minutes, or right away with Check for updates.
set -e
[ $# -ge 1 ] || { echo "usage: $0 <version> [notes]"; exit 1; }
cd "$(dirname "$0")"
ver=$1
notes=$(printf '%s' "${2:-}" | sed 's/\\/\\\\/g; s/"/\\"/g')
name="underkarst-$ver.zip"
mkdir -p update
rm -f update/underkarst-*.zip
(cd app && zip -qrX "../update/$name" . -x '.*')
sum=$(sha256sum "update/$name" | cut -d' ' -f1)
build=$(echo "$ver" | awk -F. '{printf "%d%02d%02d", $1, $2, $3}')
cat > update/latest.json <<JSON
{
 "build": $build,
 "version": "$ver",
 "notes": "$notes",
 "web": { "file": "$name", "sha256": "$sum" }
}
JSON
echo "Wrote update/$name and update/latest.json."
echo "Now: git add -A && git commit -m \"Underkarst $ver\" && git push"
