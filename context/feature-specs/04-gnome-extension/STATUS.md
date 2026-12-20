# 04 – GNOME extension — status

Wayland stops normal apps from reading the active window or moving other windows. A small GNOME Shell extension runs inside the compositor and offers both over the session D-Bus. That unlocks window connectors and switching deck pages by the focused app.

| # | Sub-feature | Layer | Depends on | Status | PR |
|---|---|---|---|---|---|
| 01 | [Shell extension + D-Bus interface](01-shell-extension-dbus.md) | Extension | – | ✅ Done (verified in a headless GNOME Shell 50.6; live-session check pending) | `integration` |
| 02 | [Daemon D-Bus client + `context` message](02-daemon-dbus-client.md) | Protocol + Daemon | 01, 01-skeleton | 🟨 Done; phone check pending | `integration` |
| 03 | [Window connectors](03-window-connectors.md) | Daemon | 02, 02-core-connectors/01 | 🟨 Done (ids renamed to lowercase kebab); verified in a headless GNOME Shell 50.6; phone check pending | `integration` |
| 04 | [Context rules (auto page switch)](04-context-rules.md) | Protocol + Daemon + Deck | 02, 03-builder/01 | 🟨 Implemented, tests green; phone check pending | `main` |

01 can start right away because it doesn't depend on the TS repo. 03 and 04 can run in parallel after 02.

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## Key decisions
- **Keep the extension small and dumb.** It only reports windows and carries out window actions. All logic (rules, mapping) lives in the daemon.
- **D-Bus name `org.controllerdeck.Shell`, path `/org/controllerdeck/Shell`**, on the session bus. Any process of the user's session can call it, which is acceptable because only the same user can already do that.
- Windows are identified by GNOME's stable window id (`meta_window.get_id()`), sent as D-Bus `t` (uint64) because it can exceed 32 bits. Apps are identified by `wm_class` and the app id from `Shell.WindowTracker`.
- Target the GNOME Shell version installed on Fedora 44 (ESM extension format, GNOME 45+).

## Out of scope, planned for
- Publishing on extensions.gnome.org. It is installed locally by `scripts/install.sh`.
- Reading the terminal's cwd for "Claude Code in the current project". It may come later using the window title (Ptyxis shows the cwd in its title).

## Branches
- Feature branch: `feat/gnome-extension`. Each sub-feature gets its own branch and a PR into it. One PR merges it into `main` at the end.
