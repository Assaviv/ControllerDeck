#!/usr/bin/env bash
# ControllerDeck installer (first version). Idempotent: safe to run again.
#   - installs ydotool (dnf)
#   - udev rule: /dev/uinput writable by the `input` group
#   - adds you to `input` (log out and back in afterwards)
#   - installs + enables the ydotoold systemd *user* unit
# Run as your normal user; it calls sudo only for the system steps.
set -euo pipefail

if [[ ${EUID} -eq 0 ]]; then
  echo "Run as your normal user, not root (sudo is used where needed)." >&2
  exit 1
fi

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
USER_NAME="$(id -un)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UDEV_RULE=/etc/udev/rules.d/80-uinput.rules
UDEV_LINE='KERNEL=="uinput", GROUP="input", MODE="0660", OPTIONS+="static_node=uinput"'
NEED_RELOGIN=0
UNIT_CHANGED=0

step() { printf '\n==> %s\n' "$*"; }

step "ydotool"
if command -v ydotool >/dev/null && command -v ydotoold >/dev/null; then
  echo "already installed"
else
  sudo dnf install -y ydotool
fi

step "udev rule ${UDEV_RULE}"
if [[ -f ${UDEV_RULE} ]] && grep -qxF "${UDEV_LINE}" "${UDEV_RULE}"; then
  echo "already present"
else
  echo "${UDEV_LINE}" | sudo tee "${UDEV_RULE}" >/dev/null
  sudo udevadm control --reload-rules
  sudo udevadm trigger --name-match=uinput || true
  echo "written"
fi
# Make sure the module is loaded now and at boot.
if [[ ! -f /etc/modules-load.d/uinput.conf ]]; then
  echo uinput | sudo tee /etc/modules-load.d/uinput.conf >/dev/null
fi
sudo modprobe uinput || true

step "group input for ${USER_NAME}"
if id -nG "${USER_NAME}" | tr ' ' '\n' | grep -qx input; then
  echo "already a member"
else
  sudo usermod -aG input "${USER_NAME}"
  NEED_RELOGIN=1
  echo "added (log out and back in for it to apply)"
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
if [[ ${NEED_RELOGIN} -eq 1 ]] || ! id -nG | tr ' ' '\n' | grep -qx input; then
  # This session doesn't have the group yet: enable for next login, don't start now.
  systemctl --user enable ydotoold.service
  echo "enabled; it starts after you log out and back in"
else
  systemctl --user enable --now ydotoold.service
  if [[ ${UNIT_CHANGED} -eq 1 ]]; then systemctl --user restart ydotoold.service; fi
  echo "enabled and running: $(systemctl --user is-active ydotoold.service)"
fi

step "done"
if [[ ${NEED_RELOGIN} -eq 1 ]]; then
  echo "Log out and back in, then check: systemctl --user status ydotoold"
fi
