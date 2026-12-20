# 03 – Apps, terminal, Claude Code

## Goal
Launch any installed app, open a new terminal in a folder, and start Claude Code in a chosen project, each with one tap.

## Implementation
1. `src/connectors/apps/desktop-entries.ts`: scan `/usr/share/applications`, `~/.local/share/applications` and the flatpak export dirs. Parse the `.desktop` files (`Name`, `Icon`, `NoDisplay`, `Exec`) and cache the result, refreshing it with a watcher.
2. `apps.launch`: params `{ app: string }` with `.meta({widget:'app-picker'})`. The options provider returns the desktop ids, and validation requires the id to exist. The run step calls `gtk-launch <id>`.
3. `files.open-folder`: params `{ path }` with `.meta({widget:'folder'})`, which must exist and be under `$HOME`. The run step calls `gio open path`.
4. `terminal.new`: params `{ cwd?: folder }` → `ptyxis --new-window -d <cwd>`. If ptyxis is missing, fall back to `gnome-terminal --working-directory`.
5. `claude.open`: params `{ project: folder, args?: enum['', '--continue', '--resume'] }` → `ptyxis --new-window -d <project> -- claude [args]`.
   - Look up `claude` on PATH at startup, since mise shims are involved. The daemon's systemd unit must have the user's PATH (`Environment=PATH=…`, or `ExecStart` via `bash -lc` with fixed args).
6. `dev.open-in-vscode`: params `{ folder }` → `code <folder>`.

## Scope Limits
- No free-form arguments. `claude` args come from a fixed enum.
- "Current project" (the folder of the active terminal or VS Code window) needs window context, so it waits for 04.

## Dependencies
- System: `ptyxis` (Fedora default), `gtk-launch` (gtk3), `code` (optional).

## Check When Done
Ids as built: `apps.launch`, `files.open-folder`, `terminal.new`, `claude.open`, `dev.open-in-vscode` (kebab-case: `ConnectorId` has no capitals).
- [ ] The app picker options list Firefox, VS Code and the other installed apps, and launching works. (Picker verified against the real system: 55 visible apps incl. `org.mozilla.firefox.desktop`, `com.microsoft.VSCode.desktop`; launching is unit-tested with a mocked execa, needs a manual tap.)
- [ ] `terminal.new` with cwd `~/Repositories/Controller/ControllerDeck` opens there. (argv unit-tested; manual check pending.)
- [ ] `claude.open` starts Claude Code in the project with `--continue`. (argv unit-tested; manual check pending.)
- [x] A path outside `$HOME`, or one that doesn't exist, is rejected. (Also symlinks escaping `$HOME`, relative paths, and files.)
- [x] Unknown desktop ids are rejected; `claude` args only from the enum.
- [x] `scripts/systemd/controllerdeck.service` sets a PATH that includes `~/.local/bin` (where `claude` lives).
