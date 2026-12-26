#!/bin/sh
# Build the desktop versions: desktop/build.sh <version> <output folder>
# Makes underkarst_<version>_amd64.deb and Underkarst-<version>-windows.zip from app/.
# Needs node, zip, unzip, dpkg-deb. Electron is downloaded once and checked.
set -e
V=$1; mkdir -p "$2"; OUT=$(cd "$2" && pwd); cd "$(dirname "$0")"; HERE=$(pwd)
E=33.4.11; C=${CACHE:-$HOME/.cache/underkarst-build}; mkdir -p "$C"
get() { f="electron-v$E-$1.zip"; [ -f "$C/$f" ] || curl -fsSL -o "$C/$f" "https://github.com/electron/electron/releases/download/v$E/$f"; echo "$2  $C/$f" | sha256sum -c --quiet -; }
get linux-x64 212d431c7c916292311c797cd91f84467c5abd6e6983cf24b162efff64cee8a9
get win32-x64 f64c8a5a81d9b420b636fdba13e180f49d69f2198e1d86a8b01f858b17a9483c
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
app() { mkdir -p "$1/game"; cp main.js preload.js icon.png "$1/"; cp -r ../app/. "$1/game/"; sed "s/\"version\": \"[^\"]*\"/\"version\": \"$V\"/" package.json > "$1/package.json"; }

# ---- Ubuntu
D=$T/deb; O=$D/opt/underkarst; mkdir -p "$O" "$D/usr/bin" "$D/usr/share/applications" "$D/DEBIAN"
unzip -q "$C/electron-v$E-linux-x64.zip" -d "$O"; mv "$O/electron" "$O/underkarst"; rm -f "$O/resources/default_app.asar"
find "$O/locales" -type f ! -name 'en-US.pak' -delete; app "$O/resources/app"
for s in 64 512; do mkdir -p "$D/usr/share/icons/hicolor/${s}x$s/apps"; done
cp icon-64.png "$D/usr/share/icons/hicolor/64x64/apps/underkarst.png"; cp icon.png "$D/usr/share/icons/hicolor/512x512/apps/underkarst.png"
ln -s /opt/underkarst/underkarst "$D/usr/bin/underkarst"
cat > "$D/usr/share/applications/underkarst.desktop" <<X
[Desktop Entry]
Name=Underkarst
Comment=Explore realistic limestone caves in first person
Exec=/opt/underkarst/underkarst %U
Icon=underkarst
Terminal=false
Type=Application
Categories=Game;AdventureGame;
StartupWMClass=Underkarst
X
find "$D" -type d -exec chmod 755 {} +; find "$O" -type f -exec chmod go+r,go-w {} +
cat > "$D/DEBIAN/control" <<X
Package: underkarst
Version: $V
Section: games
Priority: optional
Architecture: amd64
Installed-Size: $(du -sk "$D" | cut -f1)
Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libasound2 | libasound2t64, libgbm1, libdrm2, libxkbcommon0, libxss1
Maintainer: Cadieux Carpentry LLC <noreply@cadicarp.com>
Description: Underkarst - realistic limestone caving game
 Rig ropes, crawl, swim and climb down through randomly grown caves,
 survey and photograph what you find, and get back out.
X
cat > "$D/DEBIAN/postinst" <<'X'
#!/bin/sh
set -e
# Electron's sandbox helper must be setuid root (Ubuntu 24.04 blocks the other kind of sandbox)
chown root:root /opt/underkarst/chrome-sandbox
chmod 4755 /opt/underkarst/chrome-sandbox
command -v update-desktop-database >/dev/null && update-desktop-database -q /usr/share/applications || true
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
exit 0
X
cat > "$D/DEBIAN/postrm" <<'X'
#!/bin/sh
command -v update-desktop-database >/dev/null && update-desktop-database -q /usr/share/applications || true
exit 0
X
chmod 755 "$D/DEBIAN/postinst" "$D/DEBIAN/postrm"
dpkg-deb --root-owner-group -Zxz -z9 --build "$D" "$OUT/underkarst_${V}_amd64.deb" >/dev/null

# ---- Windows
W=$T/win/Underkarst; mkdir -p "$W"; unzip -q "$C/electron-v$E-win32-x64.zip" -d "$W"; mv "$W/electron.exe" "$W/Underkarst.exe"
rm -f "$W/resources/default_app.asar" "$W/vk_swiftshader.dll" "$W/vk_swiftshader_icd.json"; find "$W/locales" -type f ! -name 'en-US.pak' -delete; app "$W/resources/app"
[ -d "$C/node_modules/resedit" ] || npm install --silent --prefix "$C" resedit@2.0.3
NODE_PATH="$C/node_modules" node "$HERE/winicon.js" "$W/Underkarst.exe" "$HERE/icon.ico" "$V" "$C/node_modules/resedit"
rm -f "$OUT/Underkarst-$V-windows.zip"; (cd "$T/win" && zip -9qr "$OUT/Underkarst-$V-windows.zip" Underkarst)
for f in "$OUT/underkarst_${V}_amd64.deb" "$OUT/Underkarst-$V-windows.zip"; do [ "$(stat -c %s "$f")" -lt 104000000 ] || { echo "$f is too big for GitHub (100 MB)"; exit 1; }; done
ls -l "$OUT"
