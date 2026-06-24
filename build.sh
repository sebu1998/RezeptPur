#!/usr/bin/env bash
#
# Wandelt den Web-Extension-Ordner in ein Safari-/Xcode-Projekt um.
# Voraussetzung: Xcode + Command Line Tools installiert.
#
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/extension"
OUT="$HERE/xcode"

# Icons (neu) erzeugen, falls Python vorhanden ist.
if command -v python3 >/dev/null 2>&1; then
  python3 "$HERE/tools/generate_icons.py"
fi

mkdir -p "$OUT"

xcrun safari-web-extension-converter "$SRC" \
  --app-name "Rezept Pur" \
  --bundle-identifier "com.sebastianbuehrmann.rezeptpur" \
  --project-location "$OUT" \
  --macos-only \
  --copy-resources \
  --no-open \
  --force

# Deployment-Target normalisieren (Konverter setzt teils zu alte Werte).
PBX="$(find "$OUT" -name project.pbxproj | head -1)"
if [ -n "$PBX" ]; then
  /usr/bin/sed -i '' -E 's/MACOSX_DEPLOYMENT_TARGET = [0-9.]+;/MACOSX_DEPLOYMENT_TARGET = 12.0;/g' "$PBX"
  echo "Deployment-Target auf 12.0 normalisiert."
fi

echo
echo "Fertig. Xcode-Projekt liegt unter: $OUT"
echo "Öffnen mit:  open \"$OUT\"/*/*.xcodeproj"
