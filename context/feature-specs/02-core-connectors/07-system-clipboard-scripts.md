# 07 – System, clipboard, scripts

## Goal
Everyday system actions, clipboard snippets, and the one controlled escape hatch: user scripts placed on the PC.

## Implementation
1. `system.lock` → `loginctl lock-session`.
2. `system.screenshot`: params `{ mode: enum[interactive, screen] }`. Call GNOME's `org.gnome.Shell.Screenshot` over D-Bus (`gdbus call`), or fall back to the `Print` key via ydotool (`Print` = screenshot UI, `Shift+Print` = full screen). GNOME usually denies that D-Bus API to non-allow-listed callers, so the key fallback is the normal path.
3. `system.brightness`: params `{ mode: up|down|set, value? }` → `brightnessctl set 10%+` (skip it if the hardware is not supported).
4. `system.notify`: params `{ title, body }` → `notify-send`.
5. `clipboard.paste`: params `{ text, pasteWith: Ctrl+V | Ctrl+Shift+V (terminals), default Ctrl+V }` → `wl-copy` with the text on stdin, then `sendCombo` from `keys/ydotool.ts` (02/02).
6. `clipboard.to-phone` (ids can't be camelCase) → `wl-paste --no-newline --type text` (capped at 64 KB) is sent to the deck in the new optional `result.output` field (protocol `Result.output`, max 64 KiB; connectors return `{ output }` from `run`). The deck shows it and offers "copy on phone" (`navigator.clipboard.writeText`).
7. `scripts.run`: params `{ script }` with `.meta({widget:'script-picker'})`.
   - The options list the executable regular files directly in `~/.config/controllerdeck/scripts/`.
   - Validation: the name matches `^[\w.-]+$`, `realpath` stays inside that dir, the file is not a symlink out, and it is owned by the user.
   - Run it with no args and cwd `$HOME`, with a 60s timeout. The first 4 KB of stdout go to the result for display.

## Scope Limits
- Scripts take no arguments from the phone. Arguments can come later as a validated list of declared params.

## Dependencies
- System: `wl-clipboard`, `brightnessctl` (optional), `libnotify`.

## Check When Done
- [ ] (manual) Lock, screenshot and notify work.
- [ ] (manual) A paste-snippet tile pastes into the focused editor.
- [x] `scripts.run` with `../../bin/sh`, a symlink pointing out, or a non-executable file is rejected (tests).

## Changed after testing on the PC
- **Screenshot tool:** goes through the desktop portal (`dbus/portal.ts`) instead of GNOME Shell's own API, which refuses the daemon. The portal says whether a screenshot was taken, so the phone no longer says "saved" while the tool is still open. Closing the tool counts as cancelled. Without a portal the Print key still opens it, and the phone stays silent.
