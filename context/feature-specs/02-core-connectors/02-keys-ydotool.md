# 02 – Keys via ydotool

## Goal
Send key combos and type text into the focused window on Wayland. This covers Back (Alt+Left), Forward (Alt+Right), copy/paste, and any shortcut.

## Implementation
1. `scripts/install.sh` (first version, idempotent):
   - `sudo dnf install ydotool`
   - The udev rule `/etc/udev/rules.d/70-controllerdeck-uinput.rules`: `KERNEL=="uinput", SUBSYSTEM=="misc", TAG+="uaccess", OPTIONS+="static_node=uinput"`. systemd-logind gives the user at the active seat an ACL on `/dev/uinput`. No `input` group membership: that group can read every keyboard (`/dev/input/*`), so any process of the user could keylog. (Changed from the first draft's group rule on 2026-12-20.)
   - A user unit `ydotoold.service` with `--socket-path=$XDG_RUNTIME_DIR/.ydotool_socket`, enabled with `systemctl --user enable --now`.
2. `src/connectors/keys/keymap.ts`: map from friendly names (`Ctrl`, `Alt`, `Shift`, `Super`, `A`–`Z`, `F1`–`F12`, `Left`, `Enter`, …) to Linux input event codes.
3. `keys.combo`: params `{ combo: string }` with `.meta({widget:'key-combo'})`, validated against the keymap (e.g. `Ctrl+Shift+T`). The run step presses the keys in order and releases them in reverse (`ydotool key 29:1 42:1 20:1 20:0 42:0 29:0`), with `YDOTOOL_SOCKET` set.
4. `keys.type`: params `{ text: string max 2000 }` → `ydotool type --file -` with the text on stdin, so it never appears in the argv or `ps`.
5. Health check: if the socket is missing, invokes return `ok:false, error:'ydotoold not running'`, and the deck shows that error.

## Scope Limits
- No mouse yet (05/05 trackpad uses the same daemon).
- US layout only for `keys.type`. Other layouts are out of scope.

## Dependencies
- System: `ydotool`.

## Check When Done
- [ ] An `Alt+Left` tile navigates back in Firefox/Chrome. A `Ctrl+Shift+T` tile reopens a tab.
- [ ] `keys.type` with "hello world" types it into gedit.
- [x] An invalid combo (`Ctrl+Banana`) is rejected by validation.
- [ ] Running the install script a second time is harmless.
