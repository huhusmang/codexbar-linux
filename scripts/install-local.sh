#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UUID="codex-bar@huhu.dev"
EXT_DIR="$HOME/.local/share/gnome-shell/extensions/$UUID"

mkdir -p "$EXT_DIR"
rm -rf "$EXT_DIR"/*
cp "$REPO_ROOT/gnome-shell-extension/$UUID/extension.js" "$EXT_DIR/"
cp "$REPO_ROOT/gnome-shell-extension/$UUID/codexUsage.js" "$EXT_DIR/"
cp "$REPO_ROOT/gnome-shell-extension/$UUID/metadata.json" "$EXT_DIR/"
cp "$REPO_ROOT/gnome-shell-extension/$UUID/prefs.js" "$EXT_DIR/"
cp "$REPO_ROOT/gnome-shell-extension/$UUID/stylesheet.css" "$EXT_DIR/"
cp "$REPO_ROOT/gnome-shell-extension/$UUID/README.md" "$EXT_DIR/"
mkdir -p "$EXT_DIR/schemas"
cp "$REPO_ROOT/gnome-shell-extension/$UUID/schemas/org.gnome.shell.extensions.codex-bar.gschema.xml" \
   "$EXT_DIR/schemas/"

glib-compile-schemas "$EXT_DIR/schemas"

cat <<EOF
Installed Codex Bar to:
  $EXT_DIR

Next steps:
  1. Log out and log back in to GNOME.
  2. Enable the extension:
     gnome-extensions enable $UUID
EOF
