# 03 – KDE Plasma

## Goal
On Plasma 6 with Wayland, everything that works on GNOME works too, including window actions and switching pages by the active app.

## Implementation
1. **Windows through KWin scripts** (`platform/linux/kde/windows.ts`). KWin runs JavaScript that can list and control windows. It is loaded over D-Bus (`org.kde.KWin`, `/Scripting`), so nothing has to be installed.
   - **Watcher:** one script that stays loaded. It listens to `workspace.windowActivated` and title changes, and reports with `callDBus` to the daemon.
   - **Commands:** a KWin script can't receive D-Bus calls. For each command the daemon writes a small script, loads it, runs it and unloads it. The script reports its result with `callDBus`.
   - The daemon owns the name `org.controllerdeck.Daemon` on the session bus with one method, `Report(token, json)`. Every script gets a random token; reports with another token are ignored. Any program of this user can call the method, so it only accepts window data and starts nothing.
   - Script files go into a private folder in `$XDG_RUNTIME_DIR`, mode 0600, and are deleted after use.
   - **No text is pasted into a script.** Values are checked first (window id, workspace number, action from a fixed list) and written with `JSON.stringify`.
   - A bus name without a dot in `callDBus` has [crashed KWin](https://bugs.kde.org/show_bug.cgi?id=494869). Ours has dots; a test keeps it that way.
2. **Same interface as GNOME:** list, focus, focus app, cycle app, move to workspace, switch workspace, maximize, minimize, fullscreen, close. Workspaces are KDE's virtual desktops, counted from 0 inside the daemon.
3. **KWin restarts:** watch the name `org.kde.KWin`. When it comes back, load the watcher again. On shutdown, unload it.
4. **Screenshot:** the portal code we have (`dbus/portal.ts`), answered by KDE's portal. The key fallback opens Spectacle.
5. **The rest:** `loginctl lock-session`, `notify-send`, `wl-copy`, `wpctl` and `playerctl` are expected to work unchanged; check each one. Pairing codes are critical notifications: they must stay visible and appear with "Do not disturb" on.
6. **App names:** the `resourceClass` or desktop file name KWin reports must match the app list, as `platform/linux/app-name.ts` does for GNOME.
7. **Installer:** on KDE, skip the GNOME extension and add Konsole to the terminals to look for.

## Scope Limits
- Plasma 6 on Wayland. Plasma 5 and X11 are not supported.
- No KWin plugin in C++ and no Plasma widget.
- KDE Activities are ignored.

## Dependencies
- [01](01-platform-layer.md), and the installer from [02](02-installer-and-distros.md).
- KWin's [scripting API](https://develop.kde.org/docs/plasma/kwin/api/). Check every name used against it for the Plasma version tested.

## Open questions
Answer these first, in a VM, before writing the rest:
- How long does a command take from press to result? Aim for under 150 ms. If loading a script each time is too slow, keep one script loaded that asks the daemon for work.
- Does `callDBus` pass its answer back to the script on Plasma 6? The alternative above needs it.
- Is focus taken from a full-screen app, or does KWin only mark the window as wanting attention?

## Check When Done
- [ ] Unit tests with a fake KWin on a private bus: all actions, a wrong token, a restart of KWin.
- [ ] Window titles with quotes, backslashes, line breaks and Hebrew arrive unchanged.
- [ ] Plasma 6 VM: the 02 and 04 checklists in `TESTING.md` pass.
- [ ] After `kwin_wayland --replace`, the focused app shows on the phone again within 5 s.
- [ ] After the daemon stops, none of our scripts is left loaded.
- [ ] Screenshot: "saved" only after the picture was taken; silent when cancelled.
