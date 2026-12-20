# 02 – Core connectors — status

The built-in catalog the builder chooses from: keys, apps, terminal and Claude Code, web search, media, system, and sequences.

| # | Sub-feature | Layer | Depends on | Status | PR |
|---|---|---|---|---|---|
| 01 | [Connector framework + catalog](01-connector-framework.md) | Protocol + Daemon | 01-skeleton | ⬜ Not started | |
| 02 | [Keys via ydotool](02-keys-ydotool.md) | Daemon + install | 01 | ⬜ Not started | |
| 03 | [Apps, terminal, Claude Code](03-apps-terminal-claude.md) | Daemon | 01 | ⬜ Not started | |
| 04 | [Web search + prompt-on-phone](04-web-search.md) | Protocol + Daemon + Deck | 01 | ⬜ Not started | |
| 05 | [Media + volume](05-media-volume.md) | Daemon | 01 | ⬜ Not started | |
| 06 | [Sequence](06-sequence.md) | Daemon | 01 (testing needs 02) | ⬜ Not started | |
| 07 | [System, clipboard, scripts](07-system-clipboard-scripts.md) | Daemon | 01 | ⬜ Not started | |

02–07 each add separate files under `apps/daemon/src/connectors/`, so they can run in parallel after 01.

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## Key decisions
- **A connector = `{id, title, category, icon, params: zod, run}`.** The catalog sent to clients contains each connector's JSON Schema (`zod-to-json-schema`), and the builder generates its forms from it (03/05).
- **UI hints live in the schema.** `.describe()` holds the label. `.meta({ widget: 'app-picker' | 'script-picker' | 'key-combo' | 'folder' })` holds widgets that a plain JSON Schema can't express.
- **Spawning goes through one helper**, `ctx.exec(cmd, args)`. It always uses argv with `shell: false`, a 10s timeout, and logs the call.
- **Pick the tool that works on GNOME Wayland:** `ydotool` (uinput) for keys, `gio`/`gtk-launch` for opening things, `ptyxis` for the terminal, `playerctl`/`wpctl` for media.
- Picker data (installed apps, scripts) is served by `options` providers on the connector, so the builder never asks for a raw path.

## Out of scope, planned for
- Window focus and workspace connectors need the GNOME extension (04/03).
- Slider-bound connectors (volume, brightness, scroll) get continuous input in 05/04. Here they take a fixed step or value.
- Per-app key presets ("VS Code: command palette") can be added later as starter tiles; they don't need new connectors.

## Branches
- Feature branch: `feat/core-connectors`. Each sub-feature gets its own branch and a PR into it. One PR merges it into `main` at the end.
