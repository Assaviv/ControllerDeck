# 04 – Sway and Hyprland

## Goal
On Sway and Hyprland, window actions and switching pages by the active app work. Tools that these desktops don't include are optional, and tiles that need them say what to install.

## Implementation
1. **Sway** (`platform/linux/sway/sway.ts`): its socket at `$SWAYSOCK`, spoken directly from Node (the i3 protocol: a short header and JSON).
   - `get_tree` lists windows. A subscription to `window` and `workspace` reports changes.
   - Commands name the window by its number: `[con_id=…] focus`, `kill`, `fullscreen toggle`, `move container to workspace number …`.
   - A command is one string, so it is built only from numbers and fixed words. Nothing from the phone or a window title goes into it.
2. **Hyprland** (`platform/linux/hyprland/hyprland.ts`): two sockets in `$XDG_RUNTIME_DIR/hypr/$HYPRLAND_INSTANCE_SIGNATURE/`, one for requests, one for events.
   - Same rule for building commands. Window addresses are checked as hexadecimal.
   - Hyprland changes its commands between versions. Read the version, and support the ones that were tested.
3. **What has no meaning here:** tiling desktops have no "minimize", and "maximize" is not the same thing. `windowAction` says per action whether it is supported. The builder hides those that aren't, and a tile that already uses one shows "Not available on Sway".
4. **Workspaces** are named and made on demand. Our workspace number maps to the workspace with that number, and switching to one that doesn't exist creates it.
5. **Lock:** `loginctl lock-session` does nothing unless something listens for it. Settings gets a "lock command" to choose from a fixed list of known lockers that are installed (`swaylock`, `hyprlock`). It is a choice, not free text.
6. **Screenshot:** `slurp` to select and `grim` to save. Both report success or cancel, so "saved" stays correct. If one is missing, the tile says so. Not the portal: those of Sway and Hyprland only start the same two programs, and don't say what is missing.
7. **Pairing code:** if no notification service answers, the daemon prints the code in its own terminal, and the phone says "Look at the terminal where ControllerDeck runs". This also helps other desktops without notifications.
8. **Environment:** a user service may start before the desktop has set its variables. Wait for them, or find the socket in `$XDG_RUNTIME_DIR`. The README shows the line that passes them to systemd.

## Scope Limits
- Sway and Hyprland only. i3 (X11), river, niri and others are not included.
- No changes to the user's desktop configuration.

## Dependencies
- [01](01-platform-layer.md), and the installer from [02](02-installer-and-distros.md).
- Optional: `grim`, `slurp`, a locker, a notification service.

## Check When Done
- [x] Unit tests with a fake socket for each: split messages, a lost connection, a restart, unknown fields.
- [x] A window title that contains a Sway command does nothing. *(Also with a real window in Sway 1.12, as title and as app id)*
- [x] Sway, running nested or in a VM: list, focus, close, fullscreen, move and switch workspace. *(Sway 1.12, headless in an Arch container, Wayland and X11 windows)*
- [ ] Hyprland in a VM: the same, on the versions the README names. *(Not run: 0.57.2 doesn't start without a GPU. Its parser, `--verify-config`, took our Lua commands. The plain commands for older versions come from the source only.)*
- [ ] The focused app reaches the phone within half a second; page rules work. *(On Sway in the container a new window reached the WebSocket after 0.16 s. A page rule with a phone is open.)*
- [x] Without a notification service, pairing still works with the code from the terminal. *(Container, with the real daemon)*
- [x] Without `grim` and `slurp`, the screenshot tile gives a reason and no "saved".

## As built
- **Files** in `apps/daemon/src/platform/linux/`: `compositor.ts` (sockets, following, the window actions), `sway/sway.ts` and `hyprland/hyprland.ts` (how each one talks), `compositor-session.ts` (lock and screenshot), `tiling.ts` (puts them together), `own-terminal.ts`.
- **Commands** hold fixed words, a window id of up to 20 digits (Hyprland: the same number as a hexadecimal address) and a workspace number from 1 to 100. An app is found by comparing names in the daemon, so no name gets into a command.
- **Hyprland has two command languages.** Before 0.55 plain commands, since 0.57 Lua only, and between them the config decides. The daemon asks (`j/status`) before each command.
- **Finding the desktop.** `$SWAYSOCK` or `$HYPRLAND_INSTANCE_SIGNATURE` first, then the newest socket of this user in `$XDG_RUNTIME_DIR`. A file that nobody answers on is passed over. After a lost connection it looks again every 2 seconds. With two sessions it stays with the one it found until that ends.
- **Without a desktop name** the daemon waits for GNOME, Sway and Hyprland, and takes the one that answers. Not every way to start Sway sets `XDG_CURRENT_DESKTOP`.
- **Limits:** a message of at most 8 MB, an answer within 3 seconds, and at most ten changes of the window a second to the phones.
- **Workspaces:** only numbered ones have a number of ours. For a named or special one the window's workspace is -1.
- **What a desktop can't do** is in the catalog as `unavailableChoices`, per field and value with the reason. Maximize, unmaximize and minimize are not available on both. The config accepts them as before.
- **Lock:** the locker runs as `controllerdeck-lock.service` in the user's systemd, so it outlives the daemon. `swaylock -f` returns when the screen is locked. `hyprlock` doesn't say it, so Hyprland is asked; Sway can't be asked, so `hyprlock` isn't offered there. Without its config file hyprlock ends at once, and the phone says that it could not lock.
- **Pairing code:** outside GNOME the daemon first asks the session bus to start a notification service, for at most 3 seconds. If none answers, the code goes to `/dev/tty`, the terminal the daemon was started in, and the phone gets `code.shown`. The code for answering Claude (09/05) goes the same way, with its text.
- **Never to standard output:** under systemd that is the journal, where the code would stay and other programs could read it. A service, or a daemon started by the desktop's `exec`, has no terminal. Then nothing is printed, and the phone says what to do.
- **On GNOME** none of this runs: the same `notify-send`, and no terminal.
- **Test container:** Arch, with `WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1`. `/usr/bin/sway` has a file capability that a container refuses; `setcap -r` in the container solves it.
