# 02 – Installer and other GNOME distributions

## Goal
On Ubuntu, Debian and Arch with GNOME, `scripts/install.sh` sets everything up, and every feature works as on Fedora.

## Implementation
1. **Package manager** (`scripts/lib/packages.sh`): find `dnf`, `apt-get` or `pacman`, and map our names to theirs. Unknown: print what is missing and go on without installing.

   | Needed for | Commands |
   |---|---|
   | Keys and trackpad | `ydotool`, `ydotoold` |
   | Cable | `adb` |
   | Volume, media, brightness | `wpctl`, `playerctl`, `brightnessctl` |
   | Clipboard, notifications | `wl-copy`, `notify-send` |
   | Claude Code hook | `jq`, `curl` |
   | Bluetooth | Python packages `dbus` and `gi` for the system Python |
   | Checking uinput access | `getfacl` |

   - The package names of each distribution are looked up and tested in its container or VM while building this, not guessed.
   - The script lists what it will install and asks once. `--yes` skips the question.
2. **ydotool version.** 0.1.8 doesn't work (see [STATUS](STATUS.md)).
   - Check the installed or offered version before installing.
   - Debian 13: use backports if they are already turned on; otherwise explain how. The script doesn't add package sources.
   - Ubuntu 24.04 to 25.10: explain that keys and the trackpad need ydotool 1.x and link to its build instructions. Everything else is installed.
   - The daemon shows "ydotool is too old (needs 1.x)" for `keys` and `pointer`, instead of failing on every press.
3. **uinput access.** The `uaccess` rule is the same everywhere. Check for the ACL afterwards, as today. If the distribution's own ydotool package sets up a system service or a group rule, leave it and use our user unit; report it if both would run.
4. **systemd older than 250** (`launcher`): without `ExitType=cgroup`, start with `systemd-run --user --scope`, which doesn't stop the rest when the first process exits. `--scope` stays in the foreground, so it must not hold up the press. Read the version once at startup.
5. **Terminals.** Extend `resolveTerminal` with these, in this order after the two we have: GNOME Console (`kgx`), Konsole, Alacritty, kitty, foot, Ghostty, xterm.
   - Each has its own arguments for "folder" and "command", covered by tests.
   - `terminal` in the config settings can name one; Settings on the phone offers those that are installed.
   - Debian's `x-terminal-emulator` isn't used: its arguments depend on what is behind it.
6. **GNOME versions** (`gnome-extension/`): it declares only version 50 today.
   - Test and add the versions of the supported distributions, back to 46 (Ubuntu 24.04).
   - Known risk: `maximize()` and `unmaximize()` are called without arguments. Older versions expect flags. Choose by what the function accepts.
   - Versions before 45 use another module format and stay unsupported.
7. **adb access:** if `adb devices` shows `no permissions`, the status panel says which package provides the udev rules.
8. **Docs:** README lists the supported distributions, with what was really tested and when.

## Scope Limits
- The script never adds package sources, builds ydotool, or replaces a file it didn't write.
- Bash only, no new installer program.

## Dependencies
- [01](01-platform-layer.md).
- Containers for the package step. VMs with a desktop for the rest.

## Check When Done
- [x] Package step in containers: Fedora, Ubuntu 24.04 and 26.04, Debian 13 (with and without backports), Arch. A second run changes nothing. *(2026-12-23)*
- [x] An unknown distribution gets a list of missing commands and no error. *(Debian container with `apt-get` taken away)*
- [ ] Ubuntu 26.04 VM: the 01, 02 and 04 checklists in `TESTING.md` pass.
- [ ] Ubuntu 24.04 VM: keys and trackpad say why they don't work; everything else passes.
- [ ] Arch VM with GNOME: the same checklists pass.
- [ ] VS Code opens a folder 10 out of 10 times, also with systemd older than 250. *(10 out of 10 in containers with systemd 249, 255, 259 and 262, but with a stand-in that hands over to a background process like `code`. The real VS Code is open.)*
- [x] The extension loads and all window actions work on every GNOME version it declares. *(26 checks each in a headless GNOME Shell in a container, 2026-12-23: 46.0 Ubuntu 24.04, 47.10 Fedora 41, 48.7 Debian 13, 49.10 Fedora 43, 50.1 Ubuntu 26.04, 51.2 Arch)*
- [ ] On the Fedora PC, a second run prints only "already …" lines. *(It does in a Fedora 44 container.)*

## As built
- **Files:** `scripts/install.sh`, `scripts/lib/packages.sh` (names per distribution), `platform/linux/launcher.ts`, `terminal.ts`, `ydotool-version.ts`, `usb-rules.ts`, the Terminal choice and "PC status" in `ui/manage/ManageSheet.tsx`, `gnome-extension/`.
- **Two more needs than the table above:** `gtk-launch` and `gio` (apps, links and folders) aren't there on every small installation. `adb` also brings the udev rules on Debian, Ubuntu and Arch.
- **Installer.** Exit code 0 is done, 1 means it couldn't go on or the answer was no, 2 means wrong arguments or no terminal to ask in. What still doesn't work is listed at the end. `--no-packages` leaves packages alone. On GNOME it also links the extension.
- **Finding ydotool's version.** No ydotool has `--version`. Every 1.x program contains the text `YDOTOOL_SOCKET` and 0.1.8 doesn't, so the daemon and the script read the file and start nothing. The daemon looks again only when the file changes.
- **Our `ydotoold.service` removes its socket when it stops** (`ExecStopPost`), so a stopped ydotoold is noticed within seconds.
- **ydotool on Ubuntu 26.04 and in Debian's backports switches on its own user service**, on the same socket. The script leaves it alone and says how to turn it off. The package also advises joining the `input` group; that isn't needed.
- **Backports that were just turned on** need `sudo apt-get update` first. The script says so.
- **systemd puts variables into the arguments of a service** (`${HOME}`, or a whole argument that starts with `$`). The launcher now writes `$` as `$$`. Before, a folder with such a name opened in the wrong place, on Fedora too.
- **systemd before 250:** a scope starts in the foreground, so the press waits at most half a second for an error and then lets go.
- **Terminals:** all nine were started in containers with the arguments the daemon builds: a new window in a folder with spaces, `;` and `$`, and a command with fixed arguments.
  - Ubuntu 24.04: GNOME Terminal, GNOME Console, Alacritty, kitty, foot. Debian 13: all but Ghostty (not in Debian). Ubuntu 26.04 and Arch: all but GNOME Terminal, which crashes there because its icon loader can't make its sandbox inside a container. Konsole and xterm couldn't run on 24.04, where Xwayland hangs in the container.
  - Konsole and kitty replace `$NAME` in a folder's name themselves, so a folder with a `$` in its name opens somewhere else.
  - Ptyxis runs commands through `systemd-run --scope`, and systemd 259 replaces variables there. Only `claude` with fixed arguments gets there, so nothing of ours is affected.
- **`maximize()` / `unmaximize()`** need the flags on GNOME before 49 (they failed on 46 without) and take nothing from 49 on. The extension asks the function how many arguments it has.
- **A terminal in the settings that was removed since** falls back to the first one installed. Without a choice nothing changes: Ptyxis, then GNOME Terminal, then the new ones.
- **Test containers.** Rootless podman with `--systemd=always` gives a real systemd user session, and `gnome-shell --headless --virtual-monitor 1280x720` runs in it. dbus-broker and systemd-userdbd don't work in Arch's container; `dbus-daemon` does.
