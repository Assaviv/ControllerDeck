# 04 – Actions and status

## Goal
Every action and status tile that isn't about keys, the pointer or windows works on Windows with the same names and settings as on Linux.

## Implementation

| Part | On Windows |
|---|---|
| Links and folders | The helper opens them with `ShellExecute`. Only `http`, `https` and existing folders, as today. Programs and other link types are refused |
| Apps | List from the Start menu (`shell:AppsFolder`), which covers normal and Store apps. The id is the AppUserModelID. Starting accepts only an id from the current list |
| Browser choice | Browsers registered with Windows; the link is passed as one argument to their `.exe` |
| Terminal | Windows Terminal (`wt.exe`), else PowerShell. The folder and command are separate arguments. `;` separates commands in `wt`, so it is escaped, or the action is refused |
| Claude Code | In the terminal, with the program found in [02](02-daemon-base.md) step 6 |
| VS Code | `Code.exe` with the folder. Its window comes to the front through [06](06-windows-and-context.md) |
| Volume and mute | Core Audio on the default device, speaker and microphone. Changes are reported as events, so there is no polling. At most 100% |
| Now playing, control, position | The system's media sessions. Which session counts is Windows' "current" one; the player list for the media action comes from all sessions |
| Brightness | Laptop screens through WMI (`WmiMonitorBrightness`). Without one: "No backlight", as on Linux. External monitors are not included |
| Lock | `LockWorkStation` |
| Notifications, pairing code | A Windows notification. Without one, the code goes to the daemon's window (same as [07/04](../07-linux/04-sway-hyprland.md) step 7) |
| Screenshot | Snipping Tool with a result: "saved" only for 200, silent for 499. Mode "screen" saves the whole screen into the Screenshots folder |
| Clipboard | Read and write text through the helper. Another program may hold the clipboard: try for up to 500 ms |
| CPU and memory | Node's `os.cpus()` and `os.freemem()`. No helper needed |
| Git, clock, scripts, sequences | Unchanged |

- **Saving screenshots:** the Snipping Tool only keeps a file if its own setting says so, and reading the file it hands over needs package identity. After 200, the phone says "Screenshot taken" on Windows, and "saved" only when a file was written.
- **Folders in tiles** (`homeFolder`): `~` is the user's profile folder. Drive letters, UNC paths and links that lead outside are refused, as on Linux.
- **Claude Code hook:** the installer's hook is a Bash script. Write a PowerShell version with the same rules: no output, 2 s at most, always exit 0, and the token never on the command line.
- **Layouts from another PC:** apps and folders that don't exist here show "App not installed on this PC". Nothing is translated from one system to the other.
- **Settings text:** descriptions such as "GNOME screenshot tool" become neutral.

## Scope Limits
- No action that Linux doesn't have.
- No brightness for external monitors.

## Dependencies
- [02](02-daemon-base.md), [03](03-helper.md).

## Check When Done
- [ ] The 02 checklist in `TESTING.md`, in a Windows version, passes on the real PC.
- [ ] Apps: a normal app, a Store app, and one with Hebrew in its name start. An id that isn't in the list is refused.
- [ ] `;`, `&`, `%PATH%`, `"` and `^` in a folder name or link stay plain text everywhere.
- [ ] Volume: changing it on the PC moves the slider on the phone within half a second. Changing the output device is followed.
- [ ] Spotify and a video in the browser: title, state, play/pause and seek.
- [ ] Screenshot: message only after the picture; silent after Esc.
- [ ] Claude tile: working, needs input, done.
- [ ] Apps started by the deck stay open when the daemon stops.
