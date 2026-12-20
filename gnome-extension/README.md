# ControllerDeck GNOME Shell extension

On Wayland, normal apps can't read the focused window or control other windows.
This extension runs inside GNOME Shell (target: GNOME 50) and offers both on the
session D-Bus for the ControllerDeck daemon. It is deliberately small: it reports
windows and carries out window actions. All logic lives in the daemon.

## Interface

| | |
|---|---|
| Bus name | `org.controllerdeck.Shell` (session bus) |
| Object path | `/org/controllerdeck/Shell` |
| Interface | `org.controllerdeck.Shell` |

### Signal

- `ActiveWindowChanged(s json)`: fired when focus moves to another window or the
  focused window's title changes. Debounced to 100 ms and only sent when the JSON
  changes. `json` is a window object (below), or `null` when no window has focus
  (for example while the overview is open).

### Methods

| Method | Returns | Notes |
|---|---|---|
| `GetActiveWindow()` | `s` | Window object JSON, or `null`. |
| `ListWindows()` | `s` | JSON array of window objects, most recently used first, all workspaces. |
| `FocusWindow(t id)` | `b` | Switches to the window's workspace and focuses it. |
| `FocusApp(s appId)` | `b` | Focuses the app's most recent window or launches it (`Shell.App.activate()`). `.desktop` suffix optional. |
| `CycleApp(s appId)` | `b` | If an app window has focus, focuses its next window; otherwise acts like `FocusApp`. |
| `MoveToWorkspace(t id, i ws)` | `b` | `ws` is 0-based and must already exist. |
| `SwitchWorkspace(i ws)` | `b` | `ws` is 0-based and must already exist. |
| `WindowAction(t id, s action)` | `b` | `action`: `maximize`, `unmaximize`, `minimize`, `close`, `fullscreen` (toggles). |

Methods return `false` (or `''` for the string methods) for unknown ids,
apps, workspaces or actions, and if anything throws. Errors are logged to the
shell journal with the prefix `[controllerdeck]`.

### Property

- `Version` (`s`, read-only): interface version, currently `"1"`.

### Window object

```json
{"id": 2741118878, "wmClass": "org.gnome.Ptyxis", "appId": "org.gnome.Ptyxis.desktop", "title": "~/code", "workspace": 0}
```

- `id`: `Meta.Window.get_id()`. Mutter makes this a 64-bit value with a random
  32-bit base, so it can exceed `2^32`. That's why the D-Bus `id` arguments are
  `t` (uint64), not `u`.
- `appId`: from `Shell.WindowTracker`. Windows with no matching `.desktop` file
  get a synthetic id such as `window:3`.
- `workspace`: 0-based index, or `-1` if the window is on all workspaces.
- Windows with `skip_taskbar` and windows that aren't of type `NORMAL` are left out of `ListWindows`.

## Install and enable

```sh
scripts/install-extension.sh          # symlinks this folder into ~/.local/share/gnome-shell/extensions
# log out and back in (Wayland can't restart the shell)
gnome-extensions enable controllerdeck@local
gnome-extensions info controllerdeck@local   # State: ACTIVE
```

The symlink means a `git pull` updates the files, but GNOME Shell only loads the
new code after another log out and log back in.

## Test with gdbus

```sh
D="--session --dest org.controllerdeck.Shell --object-path /org/controllerdeck/Shell"

gdbus introspect $D
gdbus call $D --method org.freedesktop.DBus.Properties.Get org.controllerdeck.Shell Version

# Watch focus changes (switch windows with Alt+Tab while this runs)
gdbus monitor --session --dest org.controllerdeck.Shell

gdbus call $D --method org.controllerdeck.Shell.GetActiveWindow
gdbus call $D --method org.controllerdeck.Shell.ListWindows
gdbus call $D --method org.controllerdeck.Shell.FocusApp org.gnome.Ptyxis.desktop
gdbus call $D --method org.controllerdeck.Shell.CycleApp org.gnome.Ptyxis.desktop
gdbus call $D --method org.controllerdeck.Shell.FocusWindow 2741118878
gdbus call $D --method org.controllerdeck.Shell.WindowAction 2741118878 maximize
gdbus call $D --method org.controllerdeck.Shell.MoveToWorkspace 2741118878 1
gdbus call $D --method org.controllerdeck.Shell.SwitchWorkspace 0

# Errors from the extension
journalctl --user -b -g controllerdeck   # or: journalctl -b /usr/bin/gnome-shell
```
