# 04 – Sway and Hyprland

## Goal
On Sway and Hyprland, window actions and switching pages by the active app work. Tools that these desktops don't include are optional, and tiles that need them say what to install.

## Implementation
1. **Sway** (`platform/linux/sway/windows.ts`): its socket at `$SWAYSOCK`, spoken directly from Node (the i3 protocol: a short header and JSON).
   - `get_tree` lists windows. A subscription to `window` and `workspace` reports changes.
   - Commands name the window by its number: `[con_id=…] focus`, `kill`, `fullscreen toggle`, `move container to workspace number …`.
   - A command is one string, so it is built only from numbers and fixed words. Nothing from the phone or a window title goes into it.
2. **Hyprland** (`platform/linux/hyprland/windows.ts`): two sockets in `$XDG_RUNTIME_DIR/hypr/$HYPRLAND_INSTANCE_SIGNATURE/`, one for requests, one for events.
   - Same rule for building commands. Window addresses are checked as hexadecimal.
   - Hyprland changes its commands between versions. Read the version, and support the ones that were tested.
3. **What has no meaning here:** tiling desktops have no "minimize", and "maximize" is not the same thing. `windowAction` says per action whether it is supported. The builder hides those that aren't, and a tile that already uses one shows "Not available on Sway".
4. **Workspaces** are named and made on demand. Our workspace number maps to the workspace with that number, and switching to one that doesn't exist creates it.
5. **Lock:** `loginctl lock-session` does nothing unless something listens for it. Settings gets a "lock command" to choose from a fixed list of known lockers that are installed (`swaylock`, `hyprlock`). It is a choice, not free text.
6. **Screenshot:** the portal, if it offers an interactive screenshot. Otherwise `slurp` to select and `grim` to save: both report success or cancel, so "saved" stays correct. If neither is installed, the tile says so.
7. **Pairing code:** if no notification service answers, the daemon prints the code in its own terminal, and the phone says "Look at the terminal where ControllerDeck runs". This also helps other desktops without notifications.
8. **Environment:** a user service may start before the desktop has set its variables. Wait for them, or find the socket in `$XDG_RUNTIME_DIR`. The README shows the line that passes them to systemd.

## Scope Limits
- Sway and Hyprland only. i3 (X11), river, niri and others are not included.
- No changes to the user's desktop configuration.

## Dependencies
- [01](01-platform-layer.md), and the installer from [02](02-installer-and-distros.md).
- Optional: `grim`, `slurp`, a locker, a notification service.

## Check When Done
- [ ] Unit tests with a fake socket for each: split messages, a lost connection, a restart, unknown fields.
- [ ] A window title that contains a Sway command does nothing.
- [ ] Sway, running nested or in a VM: list, focus, close, fullscreen, move and switch workspace.
- [ ] Hyprland in a VM: the same, on the versions the README names.
- [ ] The focused app reaches the phone within half a second; page rules work.
- [ ] Without a notification service, pairing still works with the code from the terminal.
- [ ] Without `grim` and `slurp`, the screenshot tile gives a reason and no "saved".
