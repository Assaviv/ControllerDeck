# 01 – Shell extension + D-Bus interface

## Goal
A GNOME Shell extension that publishes the active-window changes and exposes window actions on D-Bus.

## Implementation
1. `gnome-extension/controllerdeck@local/`:
   - `metadata.json` (uuid, `shell-version` matching the installed shell)
   - `extension.js` (ESM, `export default class extends Extension`)
2. On `enable()`:
   - Own the bus name `org.controllerdeck.Shell` and export this interface XML:
     - Signal `ActiveWindowChanged(s json)`, where the json is `{id, wmClass, appId, title, workspace}`
     - Methods:
       - `GetActiveWindow() → s`
       - `ListWindows() → s` (json array)
       - `FocusWindow(u id) → b`
       - `FocusApp(s appId) → b`, which focuses the most recent window or launches the app
       - `CycleApp(s appId) → b`
       - `MoveToWorkspace(u id, i ws) → b`
       - `SwitchWorkspace(i ws) → b`
       - `WindowAction(u id, s action) → b`, where action is one of maximize, unmaximize, minimize, close, fullscreen
     - Property `Version`
   - Connect `global.display` `notify::focus-window` and the focused window's `notify::title`, debounced to 100ms.
3. On `disable()`: disconnect every signal and unown the name (required by extension review rules even for local use).
4. `scripts/install.sh`: copy or symlink into `~/.local/share/gnome-shell/extensions/` and run `gnome-extensions enable controllerdeck@local`. Note that the user has to log out and back in once, because Wayland can't restart the shell.

## Scope Limits
- No preferences UI and no panel icon.

## Dependencies
- None (GJS built into GNOME Shell).

## Check When Done
- [ ] `gdbus monitor --session --dest org.controllerdeck.Shell` shows a signal when switching windows.
- [ ] `gdbus call … FocusApp org.gnome.Ptyxis.desktop` focuses or launches the terminal.
- [ ] Disabling and re-enabling the extension leaves no errors in `journalctl /usr/bin/gnome-shell`.
