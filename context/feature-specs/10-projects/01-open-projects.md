# 01 – Open projects

## Goal
The daemon knows which projects are open, which one has focus, and which Claude sessions and Git repository belong to each.

## Where the information comes from
Checked on 2026-12-23 on this PC (VS Code on Fedora, GNOME), with two windows open.

| Information | Source | Documented |
|---|---|---|
| The folders that VS Code has open | `windowsState.openedWindows[].folder` in `~/.config/Code/User/globalStorage/storage.json`. Both folders were there | No, internal |
| Which window has which folder | The window's title from the desktop, for example `STATUS.md - Controller - Visual Studio Code` | The default title is |
| Which window has focus | The active window that 04 already follows | – |
| A session's folder | `cwd` in Claude Code's hooks | Yes |

## Step 0: check first
Write the answers here before building the rest.
1. Is `storage.json` written at once when a window opens or closes, and when another folder is opened in the same window? If only on exit, the title and the sessions' folders have to do.
2. Does `lastActiveWindow` follow the focus? If so, it can tell two folders with the same name apart.
3. What do the title and the file show for a `.code-workspace` file, for an unsaved workspace, and for a window without a folder?

## Implementation
1. **The list** (`projects/vscode.ts`): reads the file when it changes and keeps only the folders and workspaces of `openedWindows`. Nothing else from the file is kept or logged. Local `file:` addresses under the home folder only, checked by `resolveHomeFolder`. An unknown format gives an empty list, not an error.
2. **Windows:** each VS Code window is matched to a folder by the folder's name as one of the parts of the title (as `dev.open-in-vscode` does). If two open folders have the same name, step 0.2 decides; otherwise the window counts as unknown and the current project doesn't change.
3. **Sessions:** a session belongs to the project whose folder contains its `cwd`, the deepest one if several do.
   - **It then keeps that project.** Today a session is named after the last part of its present `cwd`, so its name changes when Claude moves to a subfolder. That is the second cause of the mix-up.
   - A session outside every open window becomes a project of its own: the Git root of its first folder, else that folder. It goes away with its last session.
4. **Git repository** of a project, the first that fits:
   1. The folder itself, or a folder above it.
   2. Its direct subfolders that hold a repository. A linked worktree (where `.git` is a file) counts only if there is nothing else. Several: the one with the newest change in `.git`.
   - Example from this PC: the window has `Controller`, which is no repository. It holds `ControllerDeck` and three worktrees of it; the answer is `ControllerDeck`.
5. **State key `projects`:**
   ```
   { projects: [{ id, name, repo?, hasWindow, sessions: [sessionId], waiting }],
     focused?: id }
   ```
   - `id` is opaque and stays the same while the project is open. Two projects with one name become "app" and "app 2", with the parent folder where there is room.
   - `focused` is the project of the VS Code window that had focus last. It stays when another app gets focus.
   - Oldest first, so tabs don't jump. At most 12.
   - Sent only when something changed, not for every title.
6. **`git:` keys** are accepted for the repositories of open projects too, next to those that the layout names.
7. **`ClaudeSession`** gets `projectId`. `project` becomes the project's name.

## Scope Limits
- Read-only: nothing is written to VS Code's files, and no VS Code extension.
- VS Code from the official packages. Insiders, VSCodium and Flatpak keep the file elsewhere; the list of places is one constant.
- Without a source for windows (no GNOME extension), there is no `focused`; the tabs still work.

## Dependencies
- 04 (windows), 05/03 and 09/06 (sessions). After 07/01 the windows come from `ctx.platform`.

## Risks
- **The file is internal** and can change with a VS Code update. Then projects come from Claude sessions only. The status panel says "VS Code windows can't be read".
- **Folder names reach every paired phone.** Today's Claude and focus tiles show them already.

## Check When Done
- [ ] Tests: two windows, one closes, another folder in the same window, a broken file, a file in a new format, a remote folder, a folder outside the home folder.
- [ ] Tests: a session whose `cwd` moves into a subfolder and a worktree keeps its project and name.
- [ ] Tests: same folder name twice; a title set by the user; a file name that equals a folder name.
- [ ] Tests: the repository for the four cases in step 4, and none at all.
- [ ] Focus on the browser keeps the project; focus on the other VS Code window changes it within half a second.
- [ ] No folder path in the log or in `projects`, apart from `repo`, which the Git tile needs.
