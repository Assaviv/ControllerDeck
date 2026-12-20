# 03 – Window connectors

## Goal
Tiles that focus, cycle, move and manage windows.

## Implementation
1. `window.focus-app`: params `{ app }` with `.meta({widget:'app-picker'})` → `FocusApp`. This is the "switch to VS Code" tile: it launches the app if it isn't running.
2. `window.cycle-app`: `{ app }` → `CycleApp`.
3. `window.action`: `{ action: enum[maximize, unmaximize, minimize, close, fullscreen] }` → applied to the active window.
4. `window.move-to-workspace`: `{ workspace: 1–10, follow: boolean }`.
5. `window.switch-workspace`: `{ workspace: 1–10 } | { direction: left|right }`.
6. When the extension is unavailable, the connectors return `ok:false, error:'GNOME extension not active'`.

## Scope Limits
- No tiling layouts.

## Dependencies
- None new.

## As built
- All five connectors are in `apps/daemon/src/connectors/window/window.connector.ts` (category `Windows`), with tests in `window.connector.test.ts` (fake shell) and `dbus/shell.dbus.test.ts` (private `dbus-daemon` + mock extension, uint64 id `2^64-1` arrives exact).
- **Shell access: optional `ctx.shell` (`ShellApi`)**, set by `createContext({ shell })`. `buildServer({ shell })` passes it in; `main.ts` builds the `ShellClient` before the server and hands it over. Tests just pass a fake object. Connectors call `requireShell(ctx)`, which throws `ConnectorError('GNOME extension not active')` when `ctx.shell` is missing or `available` is false. A failing D-Bus call is turned into the same error.
- `ShellClient` now implements `ShellApi`: `activeWindow`, `listWindows`, `focusWindow`, `focusApp`, `cycleApp`, `moveToWorkspace`, `switchWorkspace`, `windowAction`. Workspaces are 0-based there, like on D-Bus; the connectors take 1–10. Window ids stay decimal strings and become `BigInt` only at the D-Bus call.
- `window.action` and `window.move-to-workspace` act on a fresh `GetActiveWindow()` result, not the cached context. `follow: true` = `FocusWindow(id)`, which also switches workspace.
- `window.switch-workspace` params are a flat object `{workspace?} | {direction?}` with "exactly one" enforced by a refine, so the builder gets a plain object schema. Left/right go by the focused window's workspace, because the extension has no "current workspace" getter.
- The app-picker options come from `ListWindows` (one entry per open app id, label from the id: `org.gnome.Ptyxis.desktop` → `Ptyxis`).
- Protocol: `ConnectorId` stays strict lowercase-kebab (`^[a-z][a-z0-9.-]*$`). The branch first widened it to camelCase; the integration kept the strict rule and renamed the connectors to `window.focus-app`, `window.cycle-app`, `window.action`, `window.move-to-workspace`, `window.switch-workspace`.

## Follow-ups
- App picker: merge in installed apps from the `.desktop` scanner on `feat/core-connectors-03`, so apps that aren't running can be picked.
- Extension: add `GetWorkspaces() → (current, count)` so left/right works with nothing focused.

## Check When Done
- [ ] Each connector works from a phone tile. *(Every connector was run against the real extension in a headless GNOME Shell 50.6 with two windows: maximize, unmaximize, move without/with follow, switch by number and left, plus the errors for workspace 9 and an unknown app. The phone check is pending.)*
- [x] Without the extension, the error is clear and nothing crashes. *(Unit tests, and the private-bus test drops the name mid-run.)*
