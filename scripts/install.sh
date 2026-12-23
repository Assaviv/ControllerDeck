#!/usr/bin/env bash
# ControllerDeck installer for Fedora, Ubuntu, Debian and Arch. Safe to run again.
#   - packages: dnf, apt-get or pacman (lib/packages.sh); never a new package source
#   - udev rule: /dev/uinput writable by the user logged in at the screen
#     (TAG+="uaccess": a per-user ACL from systemd-logind; no group membership,
#     so no other program gets to read /dev/input/* keyboards)
#   - installs + enables the ydotoold systemd *user* unit
#   - adds the ControllerDeck hook to Claude Code (~/.claude/settings.json, backed up first)
#   - on GNOME: links the GNOME Shell extension (KDE Plasma needs nothing)
# Run as your normal user; it calls sudo only for the packages and the udev rule, after showing
# the list and asking once.
#
#   install.sh [--yes] [--no-packages]
#     --yes          don't ask
#     --no-packages  only say which packages are missing
# Exit code: 0 done (what is still missing is said at the end), 1 it couldn't go on, 2 wrong
# arguments, or a question and no terminal to ask it in.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/lib/packages.sh
source "${REPO_DIR}/scripts/lib/packages.sh"

usage() { sed -n '/^#   install.sh/,/^# arguments/s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"; }
fail() {
  echo "error: $1" >&2
  exit "${2:-1}"
}
step() { printf '\n==> %s\n' "$*"; }
NOTES=()
note() { NOTES+=("$1"); }

YES=0
PACKAGES=1
for arg in "$@"; do
  case "${arg}" in
    --yes) YES=1 ;;
    --no-packages) PACKAGES=0 ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      exit 2
      ;;
  esac
done

if [[ ${EUID} -eq 0 ]]; then
  fail "run this as your normal user, not root (sudo is used where needed)"
fi
if ! command -v systemctl >/dev/null; then
  fail "systemd not found; ControllerDeck needs it"
fi
if ! systemctl --user show-environment >/dev/null 2>&1; then
  fail "can't reach your systemd user session; run this in a terminal on the desktop"
fi

UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
# Must sort before 73-seat-late.rules, which turns the uaccess tag into an ACL.
UDEV_RULE="${ROOT}/etc/udev/rules.d/70-controllerdeck-uinput.rules"
UDEV_LINE='KERNEL=="uinput", SUBSYSTEM=="misc", TAG+="uaccess", OPTIONS+="static_node=uinput"'
MODULE_FILE="${ROOT}/etc/modules-load.d/uinput.conf"
YDOTOOL_BUILD='https://github.com/ReimuNotMoe/ydotool#build'

# ---------- What is missing ----------

MANAGER="$(package_manager)"
MISSING=()
INSTALL=()
declare -A WHAT_FOR=()

# Why the packages of this distribution can't give us ydotool; nothing when they can.
ydotool_not_offered() {
  local version
  version="$(offered_version "${MANAGER}" ydotool)"
  if [[ ${version} == 0.* ]]; then
    echo "your distribution has version ${version}, and ControllerDeck needs 1.x"
  elif [[ -z ${version} && ${MANAGER} != dnf ]]; then # dnf may be offline: it says so itself
    echo "your package sources don't have it"
  fi
}

ydotool_help() {
  echo "Keys and the trackpad won't work: $1."
  if [[ -r ${ROOT}/etc/os-release ]] && grep -qx 'ID=debian' "${ROOT}/etc/os-release"; then
    echo "  Debian 13 has it in backports: turn them on (https://backports.debian.org/Instructions/),"
    echo "  then run: sudo apt-get update, and this script again. Or build it: ${YDOTOOL_BUILD}"
  else
    echo "  Build it (${YDOTOOL_BUILD}) and run this again."
  fi
}

# Is there a ydotool we can use, now or after installing?
INPUT=1
ydotool_path="$(command -v ydotool || true)"

for need in "${NEEDS[@]}"; do
  IFS='|' read -r purpose look_for dnf apt pacman <<<"${need}"
  if [[ ${look_for} == ydotool* && -n ${ydotool_path} ]] && is_old_ydotool "${ydotool_path}"; then
    INPUT=0
    note "$(ydotool_help "${ydotool_path} is version 0.1.8, and ControllerDeck needs 1.x")"
    continue
  fi
  if is_there "${look_for}"; then continue; fi
  if [[ ${look_for} == python: ]]; then look_for='Python packages dbus and gi'; fi
  MISSING+=("$(printf '%-34s %s' "${look_for}" "${purpose}")")
  if [[ -z ${MANAGER} || ${PACKAGES} -eq 0 ]]; then
    if [[ ${look_for} == ydotool* ]]; then INPUT=0; fi
    continue
  fi
  case "${MANAGER}" in
    dnf) names="${dnf}" ;;
    apt-get) names="${apt}" ;;
    pacman) names="${pacman}" ;;
  esac
  for name in ${names}; do
    INSTALL+=("${name}")
    WHAT_FOR["${name}"]="${purpose}"
  done
done

# Leaves out of INSTALL what the package sources don't offer, and says so at the end.
keep_offered() {
  local name reason keep=()
  for name in "${INSTALL[@]}"; do
    if [[ ${name} == ydotool ]]; then
      reason="$(ydotool_not_offered)"
      if [[ -n ${reason} ]]; then
        INPUT=0
        note "$(ydotool_help "${reason}")"
        continue
      fi
    elif [[ ${MANAGER} != dnf && -z "$(offered_version "${MANAGER}" "${name}")" ]]; then
      note "${WHAT_FOR[${name}]}: your package sources don't have ${name}."
      continue
    fi
    keep+=("${name}")
  done
  INSTALL=("${keep[@]}")
}
if knows_offers "${MANAGER}"; then keep_offered; fi

NEW_RULE=0
if [[ ${INPUT} -eq 1 ]]; then
  if ! grep -qsxF "${UDEV_LINE}" "${UDEV_RULE}" || [[ ! -e ${MODULE_FILE} ]]; then NEW_RULE=1; fi
fi

# ---------- One list, one question ----------

if ((${#INSTALL[@]} + NEW_RULE > 0)); then
  if ((${#INSTALL[@]} > 0)); then
    echo "These packages will be installed with ${MANAGER}:"
    for name in "${INSTALL[@]}"; do printf '  %-36s %s\n' "${name}" "${WHAT_FOR[${name}]}"; done
  fi
  if [[ ${NEW_RULE} -eq 1 ]]; then
    echo "These files give you, the user at the screen, a virtual keyboard and mouse:"
    printf '  %s\n' "${UDEV_RULE}" "${MODULE_FILE}"
  fi
  if ! command -v sudo >/dev/null; then
    fail "sudo not found, and this needs it. Nothing was changed."
  fi
  if [[ ${YES} -eq 0 ]]; then
    if [[ ! -t 0 ]]; then
      fail "no terminal to ask in. Nothing was changed. Run it in a terminal, or with --yes." 2
    fi
    read -r -p "Go on, with sudo? [y/N] " answer || answer=
    if [[ ! ${answer} =~ ^[Yy]([Ee][Ss])?$ ]]; then
      fail "nothing was changed. --no-packages leaves the packages to you."
    fi
  fi
fi

# ---------- Packages ----------

step "packages"
if [[ ${MANAGER} == apt-get && ${#INSTALL[@]} -gt 0 ]]; then
  sudo apt-get update || echo "warning: the package lists could not all be updated" >&2
  keep_offered # the lists may say something else now, or be there for the first time
fi
if ((${#INSTALL[@]} > 0)); then
  if ! install_packages "${MANAGER}" "${INSTALL[@]}"; then
    if [[ ${MANAGER} == pacman ]]; then echo "Update the system first (sudo pacman -Syu)." >&2; fi
    fail "the packages could not be installed; see above. Run this again when that is solved."
  fi
elif ((${#MISSING[@]} == 0)); then
  echo "already installed"
else
  if [[ -z ${MANAGER} ]]; then
    echo "No package manager that this script knows (dnf, apt-get, pacman)."
  fi
  echo "Missing, install them yourself:"
  printf '  %s\n' "${MISSING[@]}"
fi

# ---------- Keys and trackpad ----------

step "access to /dev/uinput"
if [[ ${INPUT} -eq 0 ]]; then
  echo "skipped: needs ydotool 1.x"
elif [[ ${NEW_RULE} -eq 1 ]]; then
  # Make sure the module is loaded now and at boot (before triggering udev).
  if [[ ! -e ${MODULE_FILE} ]]; then
    echo uinput | sudo tee "${MODULE_FILE}" >/dev/null
  fi
  sudo modprobe uinput || true
  echo "${UDEV_LINE}" | sudo tee "${UDEV_RULE}" >/dev/null
  echo "udev rule written"
  sudo udevadm control --reload-rules || true
  sudo udevadm trigger --action=change --name-match=uinput || true
  sudo udevadm settle || true
else
  echo "udev rule already there"
fi
if [[ ${INPUT} -eq 1 ]]; then
  if ! command -v getfacl >/dev/null; then
    echo "getfacl not found: access not checked"
  elif grep -q "^user:$(id -un):rw" <<<"$(getfacl -p "${ROOT}/dev/uinput" 2>/dev/null)"; then
    echo "you already have access"
  else
    note "No access to /dev/uinput yet. Log out and back in once; the user at the screen gets it then."
  fi
fi

step "ydotoold user service"
unit="${UNIT_DIR}/ydotoold.service"
if [[ ${INPUT} -eq 0 ]]; then
  echo "skipped: needs ydotool 1.x"
elif [[ -e ${unit} ]] && ! grep -q ControllerDeck "${unit}"; then
  echo "left alone"
  note "${unit} isn't from ControllerDeck, so it was left alone. Its socket must be \$XDG_RUNTIME_DIR/.ydotool_socket."
else
  # One that was built by hand is in /usr/local/bin.
  ydotoold_path="$(command -v ydotoold)"
  wanted="$(sed "s|^ExecStart=/usr/bin/ydotoold |ExecStart=${ydotoold_path} |" "${REPO_DIR}/scripts/systemd/ydotoold.service")"
  if [[ -e ${unit} && "$(cat "${unit}")" == "${wanted}" ]] &&
    systemctl --user is-enabled --quiet ydotoold.service &&
    systemctl --user is-active --quiet ydotoold.service; then
    echo "already running"
  else
    mkdir -p "${UNIT_DIR}"
    printf '%s\n' "${wanted}" >"${unit}"
    systemctl --user daemon-reload
    systemctl --user enable ydotoold.service
    # Without access it can't start; it is tried again until the next login brings it.
    systemctl --user restart ydotoold.service || true
    sleep 1 # it says "active" for a moment before it finds that it has no access
    echo "installed: $(systemctl --user is-active ydotoold.service || true)"
  fi
  # The distribution's own service. It stays as it is; two of them get in each other's way.
  if systemctl --user is-enabled --quiet ydotool.service 2>/dev/null; then
    note "Your distribution's ydotool.service is on as well. Turn it off: systemctl --user disable --now ydotool.service"
  fi
  if systemctl is-enabled --quiet ydotool.service 2>/dev/null; then
    note "Your distribution's ydotool.service is on as well. Turn it off: sudo systemctl disable --now ydotool.service"
  fi
fi

# ---------- Claude Code and GNOME ----------

step "Claude Code hooks"
# The phone's Claude status tile (05/03). The hook reads the token the daemon writes to
# ~/.config/controllerdeck/hook-token on start, and does nothing while the daemon is down.
if ! command -v claude >/dev/null && [[ ! -d ${HOME}/.claude ]]; then
  echo "Claude Code not found; skipped (run this script again after installing it)"
elif ! command -v jq >/dev/null; then
  echo "jq not found; skipped (run this script again after installing it)"
else
  "${REPO_DIR}/scripts/hooks/install-claude-hooks.sh"
fi

step "GNOME extension"
if [[ :${XDG_CURRENT_DESKTOP:-}: == *:GNOME:* ]]; then
  "${REPO_DIR}/scripts/install-extension.sh"
elif [[ :${XDG_CURRENT_DESKTOP:-}: == *:KDE:* ]]; then
  echo "skipped: KDE Plasma needs nothing installed for window actions"
  if [[ ${KDE_SESSION_VERSION:-} != 6 || ${XDG_SESSION_TYPE:-} != wayland ]]; then
    note "Window actions and switching pages by app need Plasma 6 on Wayland."
  fi
else
  echo "skipped: this isn't GNOME"
fi

# Which program does these is a matter of taste, so none is installed.
if is_tiling; then
  if ! command -v swaylock >/dev/null && ! command -v hyprlock >/dev/null; then
    note "To lock the screen from the phone, install swaylock (or, on Hyprland, hyprlock)."
  fi
  if ! busctl --user --timeout=5 call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus \
    StartServiceByName su org.freedesktop.Notifications 0 >/dev/null 2>&1; then
    note "Nothing shows notifications here. Install a service for them, for example mako. Without one,
  the pairing code is only shown when ControllerDeck runs in a terminal."
  fi
  note "How to start ControllerDeck with this desktop: see README.md, \"Sway and Hyprland\"."
fi

step "done"
if ((${#NOTES[@]} > 0)); then
  for text in "${NOTES[@]}"; do printf -- '- %s\n' "${text}"; done
fi
