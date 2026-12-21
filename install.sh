#!/usr/bin/env bash
# Installs StudyFlow for the current user (no sudo):
#   ~/.local/lib/studyflow/            packaged app (Electron + app.asar)
#   ~/.local/bin/studyflow             launcher
#   ~/.local/share/applications/studyflow.desktop + icon
# Usage: ./install.sh [--dev-only] [--uninstall]
#   --dev-only   only install npm dependencies (for ./run.sh), do not package
#   --uninstall  remove the launcher, desktop entry and packaged app (your data is kept)
set -euo pipefail
cd "$(dirname "$0")"

APP=studyflow
LIB="$HOME/.local/lib/$APP"
BIN="$HOME/.local/bin/$APP"
DESKTOP="$HOME/.local/share/applications/$APP.desktop"
ICON="$HOME/.local/share/icons/hicolor/256x256/apps/$APP.png"

say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mxx\033[0m %s\n' "$*" >&2; exit 1; }

if [[ "${1:-}" == "--uninstall" ]]; then
  rm -rf "$LIB" "$BIN" "$DESKTOP" "$ICON" "$HOME/.config/autostart/$APP.desktop"
  command -v update-desktop-database >/dev/null && update-desktop-database "$HOME/.local/share/applications" || true
  say "Removed. Your data stays in ~/.local/share/$APP (delete it yourself if you want)."
  exit 0
fi

# Node 22+ (Electron Forge and the tests need it; Debian's packaged node is too old).
command -v node >/dev/null || die "Node.js is not on PATH. Install Node 24, for example with fnm (see DEVELOPMENT.md)."
major=$(node -p 'process.versions.node.split(".")[0]')
(( major >= 22 )) || die "Node $(node -v) is too old; need 22 or newer (fnm use 24)."
command -v npm >/dev/null || die "npm is not on PATH."

say "Installing dependencies (npm ci)"
npm ci --no-audit --no-fund

if [[ "${1:-}" == "--dev-only" ]]; then say "Done. Start with ./run.sh"; exit 0; fi

say "Running unit tests"
npm test --silent

say "Packaging for Linux x64"
rm -rf out/"StudyFlow-linux-x64"
npx electron-forge package --platform=linux --arch=x64 >/dev/null
built="out/StudyFlow-linux-x64"
[[ -x "$built/$APP" ]] || die "Packaging did not produce $built/$APP"

say "Installing to $LIB"
rm -rf "$LIB.new"; mkdir -p "$(dirname "$LIB")"
cp -a "$built" "$LIB.new"
rm -rf "$LIB"; mv "$LIB.new" "$LIB"

mkdir -p "$(dirname "$BIN")" "$(dirname "$DESKTOP")" "$(dirname "$ICON")"
cat > "$BIN" <<EOF
#!/bin/sh
exec "$LIB/$APP" "\$@"
EOF
chmod 755 "$BIN"
cp assets/icon.png "$ICON"
cat > "$DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=StudyFlow
Comment=Study planner and personal command center
Exec=$BIN %U
Icon=$APP
Terminal=false
Categories=Education;Office;
StartupWMClass=$APP
EOF
command -v update-desktop-database >/dev/null && update-desktop-database "$HOME/.local/share/applications" || true

say "Installed. Launch it from the app launcher or run: studyflow"
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) say "Note: ~/.local/bin is not on PATH in this shell.";; esac
