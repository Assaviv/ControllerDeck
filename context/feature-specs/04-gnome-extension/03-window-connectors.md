# 03 – Window connectors

## Goal
Tiles that focus, cycle, move and manage windows.

## Implementation
1. `window.focusApp`: params `{ app }` with `.meta({widget:'app-picker'})` → `FocusApp`. This is the "switch to VS Code" tile: it launches the app if it isn't running.
2. `window.cycleApp`: `{ app }` → `CycleApp`.
3. `window.action`: `{ action: enum[maximize, unmaximize, minimize, close, fullscreen] }` → applied to the active window.
4. `window.moveToWorkspace`: `{ workspace: 1–10, follow: boolean }`.
5. `window.switchWorkspace`: `{ workspace: 1–10 } | { direction: left|right }`.
6. When the extension is unavailable, the connectors return `ok:false, error:'GNOME extension not active'`.

## Scope Limits
- No tiling layouts.

## Dependencies
- None new.

## Check When Done
- [ ] Each connector works from a phone tile.
- [ ] Without the extension, the error is clear and nothing crashes.
