# 02 – Daemon on Windows

## Goal
The daemon starts on Windows, the phone connects over the cable, pairs, and shows and edits its layout. Actions that need the helper say they aren't available yet.

## Implementation
1. **Platform** (`platform/windows/index.ts`): the parts that need no helper, and "not available yet" for the others.
2. **Paths:** config in `%APPDATA%\controllerdeck`. Scripts, history, devices and the hook token are inside it, as on Linux.
3. **Private files:** `chmod` does nothing useful here. At startup, check with `icacls` that only the user, SYSTEM and Administrators can read the folder. If others can, log it and show it in the status panel; the daemon doesn't change permissions.
4. **Atomic writes** (`config/atomic.ts`, `auth/devices.ts`): renaming over an open file fails on Windows when an editor or virus scanner holds it. Try again for up to 1 s, then report "not saved". The old file is never deleted first.
5. **Watching the config file:** editors that save by replacing the file must still be noticed. Same test as on Linux.
6. **Finding programs** (`util/which.ts`): split `PATH` on `;`, look for `.exe` only.
   - VS Code's `code` and an npm-installed `claude` are `.cmd` files. Find the real program next to them (`Code.exe`; for Claude, its own `.exe` or `node.exe` with the script). Otherwise the action is unavailable, with a reason.
7. **adb:** `adb.exe` from `PATH`, else from `%LOCALAPPDATA%\Android\Sdk\platform-tools`. The watcher itself is unchanged. The status panel says when the phone's driver is missing.
8. **Stopping:** Windows has no SIGTERM. Handle Ctrl+C, closing the console window, and signing out, so held mouse buttons are released and helpers end.
9. **Scripts:** `scripts.run` allows `.ps1` and `.exe` files in the scripts folder. There is no executable bit, so the ending decides.
   - `.ps1` runs as `powershell.exe -NoProfile -NonInteractive -File <path>`, without arguments and without changing the execution policy. If the policy refuses it, the phone shows that.
   - `.bat` and `.cmd` are listed as not supported.
   - The path check also covers `\`, drive letters, UNC paths, alternate streams (`a.ps1:b`), reserved names (`CON`) and links that lead out of the folder.
10. **Line endings and text:** read `git` and script output as UTF-8, and accept CRLF.
11. **Tests:** the unit tests also run on Windows. Tests that need Linux (`dbus-daemon`, `systemd`) are marked and skipped there. Add a CI job for both systems if the user agrees to use GitHub Actions; there is none today.

## Scope Limits
- No actions beyond links, git status and scripts.
- No autostart yet ([07](07-installer.md)).

## Dependencies
- [07/01 platform layer](../07-linux/01-platform-layer.md), results of [01](01-feasibility.md).

## Check When Done
- [ ] `pnpm install`, `build` and the tests pass on Windows, including in a folder with spaces and Hebrew letters in its name.
- [ ] Phone over the cable: connect, pair, edit, save, reload. Unplug and plug in: back within 5 s.
- [ ] `netstat` shows 7420 on `127.0.0.1` only. From another device on the network, it is refused.
- [ ] A wrong Host or Origin gets 403; an unauthenticated invoke is closed with 4401.
- [ ] Every script name from step 9 that must be refused is refused.
- [ ] Saving while another program holds the file open: saved, or a clear error; never an empty file.
- [ ] A second normal user on the PC can't read the token and device files.
