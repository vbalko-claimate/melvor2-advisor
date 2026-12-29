#!/bin/sh
# Sestaví „Rádce pro Melvor.app“ i s Node.js uvnitř. S --install ji dá do ~/Applications.
set -eu
cd "$(dirname "$0")/.."
NAME="Rádce pro Melvor.app"
APP="dist/mac/$NAME"
NODE="$(node -p process.execPath)"
# Node z Homebrew potřebuje další knihovny a bez nich by se aplikace nespustila.
if otool -L "$NODE" | tail -n +2 | grep -qvE '^[[:space:]]+(/System/|/usr/lib/)'; then
  echo "Tenhle Node.js nejde přibalit, použij ten z nodejs.org." >&2
  exit 1
fi
pnpm -s build
rm -rf dist/mac
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Helpers" "$APP/Contents/Resources/server/dist" dist/mac/icon.iconset
cp mac/Info.plist "$APP/Contents/"
for part in dist/*; do
  [ "$part" = dist/mac ] || cp -R "$part" "$APP/Contents/Resources/server/dist/"
done
echo '{"type":"module"}' > "$APP/Contents/Resources/server/package.json"
cp "$NODE" "$APP/Contents/Helpers/node"
swiftc -O -swift-version 5 mac/main.swift -o "$APP/Contents/MacOS/melvor2-advisor" &
swift mac/icon.swift src/web/scenes/camp.svg dist/mac/icon.iconset
iconutil -c icns dist/mac/icon.iconset -o "$APP/Contents/Resources/icon.icns"
wait $!
codesign --force --sign - "$APP"
codesign --verify --deep "$APP"
if [ "${1:-}" = --install ]; then
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/$NAME"
  mv "$APP" "$HOME/Applications/"
  APP="$HOME/Applications/$NAME"
fi
echo "Hotovo: $APP"
