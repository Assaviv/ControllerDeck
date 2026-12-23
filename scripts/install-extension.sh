#!/usr/bin/env bash
# Install the ControllerDeck GNOME Shell extension for the current user by
# symlinking it into ~/.local/share/gnome-shell/extensions. Safe to re-run.
set -euo pipefail

UUID="controllerdeck@local"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$REPO_ROOT/gnome-extension/$UUID"
DEST_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions"
DEST="$DEST_DIR/$UUID"

if [[ ! -f "$SRC/metadata.json" ]]; then
    echo "error: extension source not found at $SRC" >&2
    exit 1
fi

mkdir -p "$DEST_DIR"

if [[ -L "$DEST" ]]; then
    if [[ "$(readlink -f "$DEST")" == "$(readlink -f "$SRC")" ]]; then
        echo "Already installed: $DEST -> $SRC"
    else
        ln -sfn "$SRC" "$DEST"
        echo "Updated symlink: $DEST -> $SRC"
    fi
elif [[ -e "$DEST" ]]; then
    echo "error: $DEST exists and is not a symlink; move it away and re-run." >&2
    exit 1
else
    ln -s "$SRC" "$DEST"
    echo "Installed: $DEST -> $SRC"
fi

if command -v gnome-shell >/dev/null; then
    major="$(gnome-shell --version | grep -oE '[0-9]+' | head -n 1)"
    if ! grep -q "\"shell-version\".*\"$major\"" "$SRC/metadata.json"; then
        echo "warning: not made for GNOME $major, so GNOME won't load it: $(grep -o '"shell-version".*\]' "$SRC/metadata.json")" >&2
    fi
fi
if grep -qx "$UUID" <<<"$(gnome-extensions list --enabled 2>/dev/null)"; then
    echo "Already enabled"
    exit 0
fi

cat <<EOF

Next steps (GNOME on Wayland cannot reload the shell in place):
  1. Log out and log back in, so GNOME Shell discovers the extension.
  2. Run: gnome-extensions enable $UUID
  3. Check: gdbus introspect --session --dest org.controllerdeck.Shell --object-path /org/controllerdeck/Shell
EOF
