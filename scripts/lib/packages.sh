# shellcheck shell=bash
# What ControllerDeck needs from the distribution, and what those packages are called there
# (07/02). Sourced by install.sh. Every name was installed in a container of Fedora 44,
# Ubuntu 24.04 and 26.04, Debian 13 and Arch.

# For the script tests: a folder in place of /.
ROOT="${CONTROLLERDECK_TEST_ROOT:-}"

# what it is for | what to look for | dnf | apt-get | pacman
# `python:` stands for the two Python packages, which have no command.
# shellcheck disable=SC2034 # used by install.sh
NEEDS=(
  'Keys and trackpad|ydotool ydotoold|ydotool|ydotool|ydotool'
  'Cable|adb|android-tools|adb android-sdk-platform-tools-common|android-tools android-udev'
  'Apps, links and folders|gtk-launch|gtk3|libgtk-3-bin|gtk3'
  'Apps, links and folders|gio|glib2|libglib2.0-bin|glib2'
  'Volume|wpctl|wireplumber|wireplumber|wireplumber'
  'Media|playerctl|playerctl|playerctl|playerctl'
  'Brightness|brightnessctl|brightnessctl|brightnessctl|brightnessctl'
  'Clipboard|wl-copy|wl-clipboard|wl-clipboard|wl-clipboard'
  'Notifications and pairing codes|notify-send|libnotify|libnotify-bin|libnotify'
  'Claude Code hook|jq|jq|jq|jq'
  'Claude Code hook|curl|curl|curl|curl'
  'Bluetooth|python:|python3-dbus python3-gobject|python3-dbus python3-gi|python-dbus python-gobject'
  'Checking access to /dev/uinput|getfacl|acl|acl|acl'
)

# Sway and Hyprland leave screenshots to other programs (07/04). Not every way to start Sway sets
# the name of the desktop.
is_tiling() {
  [[ -n ${SWAYSOCK:-} || :${XDG_CURRENT_DESKTOP:-}: == *:[Ss]way:* ||
    :${XDG_CURRENT_DESKTOP:-}: == *:Hyprland:* ]]
}
if is_tiling; then
  NEEDS+=(
    'Screenshots|grim|grim|grim|grim'
    'Screenshots of an area|slurp|slurp|slurp|slurp'
  )
fi

# The package manager we know, or nothing.
package_manager() {
  local manager
  for manager in dnf apt-get pacman; do
    if command -v "${manager}" >/dev/null; then
      echo "${manager}"
      return
    fi
  done
}

# Is what an entry of NEEDS looks for there?
is_there() {
  local name
  if [[ $1 == python: ]]; then
    "${ROOT}/usr/bin/python3" -I -c 'import dbus; from gi.repository import GLib' 2>/dev/null
    return
  fi
  for name in $1; do
    command -v "${name}" >/dev/null || return 1
  done
}

# The version of a package that would be installed; nothing when there is none.
offered_version() {
  local version=
  case "$1" in
    dnf)
      version="$(dnf -q repoquery --latest-limit=1 --queryformat '%{version}\n' "$2" 2>/dev/null | head -n 1)" || true
      ;;
    apt-get)
      version="$(LC_ALL=C apt-cache policy "$2" 2>/dev/null | awk '$1 == "Candidate:" { print $2 }')" || true
      if [[ ${version} == '(none)' ]]; then version=; fi
      ;;
    pacman) version="$(LC_ALL=C pacman -Si "$2" 2>/dev/null | awk '$1 == "Version" { print $3; exit }')" || true ;;
  esac
  echo "${version#*:}" # without the epoch
}

# False when apt has never downloaded its lists: then it can't say what is offered.
knows_offers() {
  [[ $1 != apt-get ]] || compgen -G "${ROOT}/var/lib/apt/lists/*_Packages*" >/dev/null
}

install_packages() {
  local manager="$1"
  shift
  case "${manager}" in
    dnf) sudo dnf install -y "$@" ;;
    apt-get) sudo apt-get install -y "$@" ;;
    pacman) sudo pacman -S --needed --noconfirm "$@" ;;
  esac
}

# Is this ydotool program 0.1.8? No version of it can say its number, but every 1.x reads
# YDOTOOL_SOCKET and 0.1.8 doesn't know it. A script around it counts as new.
# The daemon does the same (platform/linux/ydotool-version.ts).
is_old_ydotool() {
  [[ "$(head -c 4 "$1" | tail -c 3)" == ELF ]] && ! grep -q YDOTOOL_SOCKET "$1"
}
