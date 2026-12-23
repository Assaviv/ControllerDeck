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

## Open questions, answered
Measured on 2026-12-23 with the daemon's own code against a real KWin without a screen, in containers.

| | Plasma 6.8.4 (Fedora 44) | Plasma 6.3.6 (Debian 13) |
|---|---|---|
| List the windows, median / 95 % / longest | 9 / 11 / 13 ms | 10 / 11 / 13 ms |
| Focus a window | 8 / 10 / 11 ms | 13 / 17 / 19 ms |
| Focus an app (list, then focus) | 15 / 18 / 57 ms | 16 / 20 / 26 ms |
| 20 lists asked for at once, all done | 144 ms | 162 ms |
| `callDBus` there and back | 0.4 ms | 0.4 ms |

- **How long does a command take?** Far less than 150 ms, so each command is a script of its own that is loaded, run and unloaded. No script that asks for work is needed.
- **Does `callDBus` pass its answer back?** Yes, on both versions. When the call fails, the callback isn't called at all. We don't use it.
- **Is focus really given?** Yes, also from behind a full-screen app. The window is active and in front, not only marked.

## Corrections to the plan above
- **Line breaks in a title** become spaces before we see them: KWin does that itself. Everything else arrives unchanged. Titles are cut at 1024 characters.
- **`kwin_wayland --replace`** only makes KWin quit. `kwin_wayland_wrapper`, which a normal session uses, starts it again.
- **Screenshot of the whole screen:** a press starts Spectacle in the background with a file name, and it counts only when the file is there. Asking the portal without its window needs a permission first. The interactive mode uses the portal, then the Print key.
- **Lock screen:** GNOME switches the extension off there, so windows are unavailable while the PC is locked. KDE now does the same, with the reason "The PC is locked".
- **`WindowInfo.id`** was a number in the protocol. KWin's ids are UUIDs, so it is now any short text of letters, digits and dashes.

## Check When Done
- [x] Unit tests with a fake KWin on a private bus: all actions, a wrong token, a restart of KWin. (`kde.dbus.test.ts`; the fake runs the real scripts.)
- [x] Window titles with quotes, backslashes and Hebrew arrive unchanged. Line breaks: see the correction. (Real windows on both versions.)
- [ ] Plasma 6 VM: the 02 and 04 checklists in `TESTING.md` pass. (Only parts, in containers: see "Tested".)
- [x] After `kwin_wayland --replace`, the focused app is reported again within 5 s. (Under 1 s after KWin went down, on both versions. Not looked at on a phone.)
- [x] After the daemon stops, none of our scripts is left loaded. (Both versions. After SIGKILL they stay until the next start, which removes them.)
- [ ] Screenshot: "saved" only after the picture was taken; silent when cancelled. (Cancelling is checked on 6.3.6. Taking a picture needs a KWin with OpenGL, so only a unit test covers it.)

## As built
- **Files:** `platform/linux/kde/` (`scripts.ts` the JavaScript for KWin, `kwin.ts` the connection, `windows.ts` the actions, `index.ts`), `test/fake-kwin.ts`, `NoFocusReason.tsx` in the deck. `linux/index.ts` has a small `Desktop` interface (`windows`, `start`, `close`) with GNOME, KDE and "no desktop" behind it.
- **On other desktops nothing of this runs** and no name is taken on the bus.
- **One command at a time.** `run` answers only after the script has reported, so a command's result is there when the call returns. A token is good for one answer, so a late one can't be taken for the next command's. The limit is 3 seconds.
- **Script names are fixed:** `controllerdeck-watcher` and `controllerdeck-command`, each also with `-1` to `-4`. That is how the next start finds what a killed daemon left, and why nothing of the user's is ever unloaded.
- **KWin numbers a script by how many are loaded.** After another script is unloaded, two can have the same number, and `run` starts the wrong one. No report comes then, so ours is loaded again under the next name.
- **Only the daemon that owns the bus name touches the scripts.** A second one says "Another ControllerDeck is running".
- **Title changes** are reported at most ten times a second.
- **Focus app and cycle app** are decided in the daemon from the list. The app id is looked up among the installed apps, so a button made from the app list means the same app as the watcher's report, and as a rule made from it.
- **Reasons on the phone:** "KWin is not running", "KWin does not answer", "Window actions need Plasma 6", "Another ControllerDeck is running", "The PC is locked".

### What a wrong report could do
Any program of this user can call `Report`. The call is answered the same way for everybody, and dropped unless it comes from KWin's own address on the bus, has a token that we are waiting for, and is at most 1 MiB. What is left is a value: windows with a checked shape and length. It starts nothing.

- A program can't send as KWin. It can load a KWin script of its own, though, and it could read our script file while that exists. Then it could report a false window: the phone shows a wrong app or title, a rule turns to a wrong page, or a press goes to another window. Such a program controls KWin and all windows already.
- It could take the name `org.controllerdeck.Daemon` first. Then window actions are off and the phone says why.
- A broken message (a file handle that isn't there) makes the D-Bus library throw. Here it ends only this connection, which is back after about a second. **The GNOME client has the same weakness and is not changed:** there such a message ends the daemon.

### Tested
Rootless containers, `kwin_wayland --virtual`, real windows, the daemon's built code:

| | Plasma 6.8.4 (Fedora 44) | Plasma 6.3.6 (Debian 13) |
|---|---|---|
| All window actions, focus and cycle app, workspaces, titles, wrong ids | Yes | Yes |
| Wrong reports, a broken message, a second daemon, a frozen KWin, stop, SIGKILL | Yes | Yes |
| KWin replaced and killed | Yes | Yes |
| Lock with `loginctl`, unlock | Yes | Yes |
| Clipboard, volume (a dummy output), Konsole, app list | Yes | Yes |
| Notifications: a pairing code stays, also with "Do not disturb" | No: Plasma's panel didn't draw | Yes |
| Portal's screenshot window opens, cancel | No: the portal didn't start | Yes |

**Not tested:** a real login, a taken screenshot, keys and trackpad, brightness, Bluetooth, a media player, and a phone.
