#!/usr/bin/env bash
# ControllerDeck installer (first version). Idempotent: safe to run again.
#   - installs ydotool (dnf)
#   - udev rule: /dev/uinput writable by the user logged in at the screen
#     (TAG+="uaccess": a per-user ACL from systemd-logind; no group membership,
#     so no other program gets to read /dev/input/* keyboards)
#   - installs + enables the ydotoold systemd *user* unit
#   - adds the ControllerDeck hook to Claude Code (~/.claude/settings.json, backed up first)
# Run as your normal user; it calls sudo only for the system steps.
set -euo pipefail

if [[ ${EUID} -eq 0 ]]; then
  echo "Run as your normal user, not root (sudo is used where needed)." >&2
  exit 1
fi

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
USER_NAME="$(id -un)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
# Must sort before 73-seat-late.rules, which turns the uaccess tag into an ACL.
UDEV_RULE=/etc/udev/rules.d/70-controllerdeck-uinput.rules
UDEV_LINE='KERNEL=="uinput", SUBSYSTEM=="misc", TAG+="uaccess", OPTIONS+="static_node=uinput"'
OLD_UDEV_RULE=/etc/udev/rules.d/80-uinput.rules
UNIT_CHANGED=0

step() { printf '\n==> %s\n' "$*"; }

step "ydotool"
if command -v ydotool >/dev/null && command -v ydotoold >/dev/null; then
  echo "already installed"
else
  sudo dnf install -y ydotool
fi

step "udev rule ${UDEV_RULE}"
# Make sure the module is loaded now and at boot (before triggering udev).
if [[ ! -f /etc/modules-load.d/uinput.conf ]]; then
  echo uinput | sudo tee /etc/modules-load.d/uinput.conf >/dev/null
fi
sudo modprobe uinput || true
# An earlier draft of this script used a GROUP="input" rule; drop it if present.
if [[ -f ${OLD_UDEV_RULE} ]] && grep -q 'GROUP="input"' "${OLD_UDEV_RULE}"; then
  sudo rm -f "${OLD_UDEV_RULE}"
  echo "removed old ${OLD_UDEV_RULE}"
fi
if [[ -f ${UDEV_RULE} ]] && grep -qxF "${UDEV_LINE}" "${UDEV_RULE}"; then
  echo "already present"
else
  echo "${UDEV_LINE}" | sudo tee "${UDEV_RULE}" >/dev/null
  echo "written"
fi
sudo udevadm control --reload-rules
sudo udevadm trigger --action=change --name-match=uinput || true
sudo udevadm settle || true
if getfacl -p /dev/uinput 2>/dev/null | grep -q "^user:${USER_NAME}:rw"; then
  echo "/dev/uinput: ${USER_NAME} has rw (uaccess ACL)"
else
  echo "warning: no uaccess ACL on /dev/uinput yet; it is applied for the user at the active seat." >&2
  echo "         If key tiles report ydotoold errors, log out and back in once." >&2
fi

step "ydotoold user unit"
mkdir -p "${UNIT_DIR}"
if cmp -s "${REPO_DIR}/scripts/systemd/ydotoold.service" "${UNIT_DIR}/ydotoold.service"; then
  echo "unit up to date"
else
  install -m 0644 "${REPO_DIR}/scripts/systemd/ydotoold.service" "${UNIT_DIR}/ydotoold.service"
  UNIT_CHANGED=1
  echo "unit installed"
fi
systemctl --user daemon-reload
systemctl --user enable --now ydotoold.service
if [[ ${UNIT_CHANGED} -eq 1 ]]; then systemctl --user restart ydotoold.service; fi
echo "enabled: $(systemctl --user is-active ydotoold.service)"

step "Bluetooth packages (optional)"
# Only for connecting the phone over Bluetooth (06). Fedora Workstation ships both.
if /usr/bin/python3 -I -c 'import dbus; from gi.repository import GLib' 2>/dev/null; then
  echo "python3-dbus and python3-gobject: already installed"
else
  echo "warning: python3-dbus or python3-gobject is missing; connecting by Bluetooth won't work." >&2
  echo "         sudo dnf install python3-dbus python3-gobject   (the USB cable works without them)" >&2
fi

step "Claude Code hooks"
# The phone's Claude status tile (05/03). The hook reads the token the daemon writes to
# ~/.config/controllerdeck/hook-token on start, and does nothing while the daemon is down.
if ! command -v claude >/dev/null && [[ ! -d ${HOME}/.claude ]]; then
  echo "Claude Code not found; skipped (run this script again after installing it)"
elif ! command -v jq >/dev/null; then
  echo "warning: jq not found; skipped (sudo dnf install jq, then run this script again)" >&2
else
  "${REPO_DIR}/scripts/hooks/install-claude-hooks.sh"
fi

step "done"
echo "Check: systemctl --user status ydotoold"
