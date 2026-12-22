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
- [ ] Package step in containers: Fedora, Ubuntu 24.04 and 26.04, Debian 13, Arch. A second run changes nothing.
- [ ] An unknown distribution gets a list of missing commands and no error.
- [ ] Ubuntu 26.04 VM: the 01, 02 and 04 checklists in `TESTING.md` pass.
- [ ] Ubuntu 24.04 VM: keys and trackpad say why they don't work; everything else passes.
- [ ] Arch VM with GNOME: the same checklists pass.
- [ ] VS Code opens a folder 10 out of 10 times, also with systemd older than 250.
- [ ] The extension loads and all window actions work on every GNOME version it declares.
- [ ] On the Fedora PC, a second run prints only "already …" lines.
