# 01 – Platform layer

## Goal
Everything that depends on the operating system or the desktop sits behind one interface. Nothing changes for the user on Fedora with GNOME. Every other target is then a new implementation instead of changes across the daemon.

## Implementation
1. **Interface** (`apps/daemon/src/platform/platform.ts`). `Platform` has an `id` and these parts:

   | Part | Does | Code it takes over |
   |---|---|---|
   | `apps` | List and launch apps, app name for a window | `connectors/apps/desktop-entries.ts`, `launch.connector.ts`, `context/app-name.ts` |
   | `launcher` | Open a link or folder, start a program outside the daemon | `connectors/context.ts`, `util/detached.ts`, `util/browser.ts` |
   | `terminal` | New terminal window, with an optional command | `connectors/terminal/terminal.ts` |
   | `keys` | Key combination, type text | `connectors/keys/ydotool.ts` |
   | `pointer` | Move, click, scroll | `InputSink` in `input/ydotoold.ts` |
   | `windows` | List, focus, act, watch the active window | `ShellApi` in `dbus/shell.ts` |
   | `audio` | Volume and mute, speaker and microphone | `system/volume.ts`, `media/volume.connector.ts` |
   | `media` | Now playing, control, position | `status/media.ts`, `status/position.ts`, `media/control.connector.ts` |
   | `brightness` | Read and set | `status/brightness.ts`, `system.connector.ts` |
   | `session` | Lock, notify, screenshot | `system.connector.ts`, `screenshot.connector.ts`, `auth/notify.ts` |
   | `clipboard` | Read and write | `connectors/clipboard/` |
   | `stats` | CPU and memory | `status/sys.ts` |
   | `bluetooth` | The helper that owns the RFCOMM link | `bluetooth/helper.ts` |
   | `paths` | Config folder, private files | `paths.ts` and the `0o600` / `0o700` calls |

2. **A part is either there or says why not:** `{ ok: true, api } | { ok: false, reason }`. The reason is a short sentence for the phone, without paths or command output. Parts can change while running (`windows` comes and goes with the extension), so the state is read on use and not once at startup.
3. **Move, don't rewrite.** Today's code goes to `platform/linux/` and `platform/linux/gnome/` with its tests. Parsing and argv stay the same.
4. **Choosing** (`platform/index.ts`): `process.platform`, then `XDG_CURRENT_DESKTOP` on Linux (a list such as `ubuntu:GNOME`). `CONTROLLERDECK_DESKTOP` overrides it for tests. An unknown desktop gets the Linux parts without `windows`.
5. **Connectors** get `ctx.platform`. `ctx.exec` stays for connectors that are the same everywhere (git, scripts). `ctx.open` and `ctx.notify` stay and call the platform. `ctx.shell` is replaced by `ctx.platform.windows`.
6. **Unavailable actions.**
   - Every connector declares the parts it needs, for example `needs: ['windows']`.
   - `CatalogEntry` gets an optional `unavailable: string`. The entry stays in the catalog, so a layout that uses it is still valid.
   - Invoking it answers `ok: false` with the reason, and nothing is started.
   - The deck dims such a button and shows the reason in the tile inspector. The action picker lists it last, disabled.
   - Status tiles and sliders use their existing "no value" state.
   - `catalog` is sent again when a part appears or disappears.
7. **App ids** are opaque strings that belong to the PC. The `DESKTOP_ID` check moves into the Linux part, and each platform checks its own form.
   - A layout brought over from another PC can name an app that isn't there. The format check in the connector's schema therefore only limits length and control characters; `launch` checks the id against the installed list and answers "App not installed on this PC".
8. **Key names** stay the friendly ones (`Ctrl`, `Super`, `T`). The table to Linux codes moves to the Linux part.
9. **Starter profile** (`config/starter.ts`): leaves out tiles whose parts are missing.
10. **Status panel:** `health` gets `platform: { id, desktop?, missing: [{ part, reason }] }`.

## Scope Limits
- No new target in this step. Only Fedora with GNOME is supported when it is done.
- No plugin system: platforms are part of the repository.
- The config format doesn't change.

## Dependencies
None.

## Risks
- **Large move, no visible gain.** Do it in small commits, one part at a time, with all tests passing after each.
- **An older deck refuses a catalog with an unknown field** (the schemas are strict). The daemon serves the deck, so reloading over the cable updates it. A phone on Bluetooth has to be updated over the cable first.

## Check When Done
- [ ] No connector or status provider names a Linux tool or a D-Bus service directly. A test searches for them outside `platform/`.
- [ ] All tests that exist today pass; only their import paths and setup changed.
- [ ] With a fake platform that has no parts, the daemon starts, the deck opens, and every action answers with a reason.
- [ ] A layout with an unavailable action loads and saves, and isn't moved aside.
- [ ] Turning the GNOME extension off and on updates the window tiles on the phone without a reload.
- [ ] On the real PC, the 02 and 04 checklists in `TESTING.md` still pass.
