# 06 – Windows and page switching

## Goal
The phone shows the focused app, switches pages by it, and can focus, cycle, maximize, minimize and close windows, as with the GNOME extension. Nothing has to be installed into Windows for it.

## Implementation
1. **Active window:** `SetWinEventHook` for changes of the foreground window and of its title. Report at most every 100 ms, as the GNOME extension does.
2. **Window list:** top-level windows a user would see in Alt+Tab. Leave out tool windows, hidden windows and "cloaked" ones (suspended Store apps, other virtual desktops).
3. **Window information** has the fields it has today:
   - `id`: the window handle as a decimal string.
   - `appId`: the AppUserModelID, so it matches the app list in [04](04-actions-and-status.md). Fall back to the program's name.
   - `wmClass`: the program's name without `.exe`, for page rules.
   - Windows reuses handles. Before every action, check that the window still belongs to the same program.
4. **Actions:** maximize, restore, minimize and close (`WM_CLOSE`, so apps can still ask to save). Programs are never killed. Windows has no general full-screen command; `fullscreen` isn't offered.
5. **Focus:** restore the window if it is minimized, then `SetForegroundWindow`, then check which window is really in front.
   - If Windows refused, answer "Windows didn't allow the switch" and let the taskbar button flash.
   - Use only what row 7 of [01](01-feasibility.md) showed to be harmless. No change to system-wide settings.
6. **Virtual desktops:** switching by number has no supported function. Offer "next" and "previous" with Ctrl+Windows+arrow keys, and mark the numbered actions as unavailable. Moving windows depends on row 11 of [01](01-feasibility.md).
7. **Which actions exist** is reported per action, as built in [07/04](../07-linux/04-sway-hyprland.md) step 3. If this comes first, build it here.
8. **Page rules** written on one system name apps that the other calls something else. They stay in the layout and don't match; the rules screen shows them as "not on this PC".

## Scope Limits
- No undocumented virtual desktop interfaces: they change between Windows versions.
- No window positions or snapping.

## Dependencies
- [03](03-helper.md). VS Code's focus in [04](04-actions-and-status.md) uses this.

## Check When Done
- [ ] Switching between a browser, a Store app and Explorer shows the right name on the phone within half a second.
- [ ] The desktop, the Start menu and Alt+Tab don't make pages flash.
- [ ] The 04 checklist in `TESTING.md`, in a Windows version, passes.
- [ ] Closing an editor with unsaved text shows its question; nothing is lost.
- [ ] Focus from the phone while typing in another app: it works, or the phone says it didn't. Never "done" without a change.
- [ ] An app running as administrator is shown with its name; an action it refuses gives an error.
