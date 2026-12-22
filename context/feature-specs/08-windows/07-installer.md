# 07 – Installer

## Goal
A person with a Windows PC and no programming tools gets from the download to a working phone in about 10 minutes, and can remove everything again.

## Implementation
1. **What is delivered:** a zip with the built daemon, the deck, the helper and a Node runtime, plus `install.ps1` and `uninstall.ps1`. Developers can still build it from the repository.
2. **`install.ps1`**, without administrator rights. A second run changes nothing that is already right.
   - Copies the program to `%LOCALAPPDATA%\Programs\ControllerDeck`.
   - Creates a scheduled task that starts it when the user signs in, as that user, hidden, and starts it again if it stops. It isn't a Windows service, which couldn't reach the desktop.
   - Looks for adb. If it's missing, explains where to get Google's platform-tools and asks before downloading them.
   - Asks before adding the Claude Code hook. The settings file is backed up first, and other hooks are kept.
   - Creates a Start menu entry "ControllerDeck" that opens `http://localhost:7420`. Notifications also need this entry.
3. **`uninstall.ps1`:** removes the task, the program, the Start menu entry and the hook. It asks whether to keep the layout and paired phones.
4. **Update:** the same script. Stops the daemon, replaces the files, starts it again. The previous version stays until the new one has started, and is put back if it doesn't.
5. **Phone driver:** most phones work without one; some need the maker's USB driver. The guide and the status panel tell "no phone found" from "phone not allowed yet".
6. **Log:** `%LOCALAPPDATA%\ControllerDeck\logs`, one file per day, 7 days. There is no journal as on Linux.
7. **Builds:** made by a CI job from a tag, with SHA-256 sums published next to the zip.
8. **Docs:** README and a Windows part in `TESTING.md`.

## Decisions for the user
- **Signing.** Without a certificate, Windows warns about an unknown publisher, and Smart App Control may block the program with no way to allow it. A certificate costs money each year. Suggestion: start unsigned, and explain the warning honestly. Never tell people to turn off their protection.
- **Licence.** The repository has none, so others may not legally use or share it. That should be decided before offering a download.
- **GitHub Actions.** The project uses none today.

## Scope Limits
- No MSI, no Store, no automatic updates.
- The script changes no firewall, antivirus or execution policy setting.

## Dependencies
- [04](04-actions-and-status.md), [05](05-input.md), [06](06-windows-and-context.md).

## Check When Done
- [ ] On a fresh Windows 11 without Node, .NET or adb: from the zip to a paired phone by following the README only.
- [ ] After a restart and sign-in, the phone connects without anyone opening a window.
- [ ] A second run reports "already …" for every step.
- [ ] A broken update puts the old version back.
- [ ] After uninstalling: no task, no files, no hook; other Claude Code hooks are untouched.
- [ ] No step asks for administrator rights.
