# 02 – Core connectors — status

The built-in catalog the builder chooses from: keys, apps, terminal and Claude Code, web search, media, system, and sequences.

| # | Sub-feature | Layer | Depends on | Status | PR |
|---|---|---|---|---|---|
| 01 | [Connector framework + catalog](01-connector-framework.md) | Protocol + Daemon | 01-skeleton | ✅ Done (branch `feat/core-connectors`, not merged) | |
| 02 | [Keys via ydotool](02-keys-ydotool.md) | Daemon + install | 01 | 🟨 Code + tests done (branch `feat/core-connectors-02`); waiting for the manual test on real ydotoold | |
| 03 | [Apps, terminal, Claude Code](03-apps-terminal-claude.md) | Daemon | 01 | ⬜ Not started | |
| 04 | [Web search + prompt-on-phone](04-web-search.md) | Protocol + Daemon + Deck | 01 | ⬜ Not started | |
| 05 | [Media + volume](05-media-volume.md) | Daemon | 01 | 🟨 Code + tests done, manual checks pending (branch `feat/core-connectors-05-07`) | |
| 06 | [Sequence](06-sequence.md) | Daemon | 01 (testing needs 02) | ⬜ Not started | |
| 07 | [System, clipboard, scripts](07-system-clipboard-scripts.md) | Daemon | 01 | 🟨 Code + tests done, manual checks pending (branch `feat/core-connectors-05-07`) | |

02–07 each add separate files under `apps/daemon/src/connectors/`, so they can run in parallel after 01.

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## Key decisions
- **A connector = `{id, title, category, icon, description, params: zod, options?, run}`.** The catalog sent to clients contains each connector's JSON Schema (zod 4's native `z.toJSONSchema`, `io:'input'`; no `zod-to-json-schema` needed), and the builder generates its forms from it (03/05).
- **UI hints live in the schema.** `.describe()` holds the label. `.meta({ widget: 'app-picker' | 'script-picker' | 'key-combo' | 'folder' })` holds widgets that a plain JSON Schema can't express.
- **Spawning goes through one helper**, `ctx.exec(cmd, args)`. It always uses argv with `shell: false`, a 10s timeout, and logs the call.
- **Pick the tool that works on GNOME Wayland:** `ydotool` (uinput) for keys, `gio`/`gtk-launch` for opening things, `ptyxis` for the terminal, `playerctl`/`wpctl` for media.
- Picker data (installed apps, scripts) is served by `options` providers on the connector, so the builder never asks for a raw path.

- **Auto-registration (01):** any file named `*.connector.ts` anywhere under `apps/daemon/src/connectors/` (subfolders included) is imported at startup by `loadRegistry()` (`fs.readdir` recursive of its own dir, so it works the same for `.ts` under vitest/tsx and `.js` in `dist/`). Every export made with `defineConnector()` is registered (branded with `Symbol.for('controllerdeck.connector')`). There is no central list, so parallel connector PRs never touch a shared file. Helpers (keymaps, desktop-entry parsers) use any other name and are not scanned. A `*.connector.ts` with no connector export, a duplicate id or a malformed id throws at startup.
- **`validateAction` (01):** `registry.validateAction(connector: string, params: unknown) => { ok: true } | { ok: false; error: string }`, an arrow property so it can be passed detached: `validateAction: registry.validateAction` is the one-line swap for 03/01's `ActionValidator`. Errors: `unknown_connector`, or `invalid_params: <zod path>: <message>` (first issue, path `params` at the root, max 200 chars). `registry.parse()` is the same but also returns the parsed params; `invoke` uses it.
- **Errors (01):** a connector throws `ConnectorError('ydotoold not running')` for a message the phone should show; any other error becomes `failed`, and the stack goes to the log only.
- **`ctx` (01):** built per request by `createContext()` (so 02/04 can bind `promptOnPhone` to the invoking socket): `exec(cmd, args, {timeoutMs?, input?, cwd?, env?})` returns `{stdout, exitCode}`, `open(target)` (`gio open`, rejects `-…`), `notify(text)`, `promptOnPhone()` (throws `prompt_unavailable` until 02/04), `log`. `exec` always passes `shell:false` and throws on any option outside that allow-list, `shell` included, even through a cast. `input` is logged by length only.
- **Protocol (01):** `catalog{connectors: CatalogEntry[]}` is sent right after `hello.ok`. `CatalogEntry` adds `optionFields` (fields that have an options provider). `catalog.options{reqId, connector, field}` → `catalog.options.result{reqId, items, error?}`, sharing the per-socket rate limit with `invoke`. `invoke` is one strict object with exactly one of `connector` (+ optional `params`, treated as `{}`) or `tileId`; tile invokes answer `ok:false, error:'tile_actions_unavailable'` until 03/01 fills the extension point in `invoke.ts`. `tileTypes` from the PLAN's catalog message is not added yet (05/x).

- **Ids are lowercase (05/07):** `ConnectorId` is `^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$`, so the spec names `audio.micMute` / `clipboard.toPhone` became `audio.mic-mute` / `clipboard.to-phone`.
- **Connector output (07):** `run` may return `{ output: string }`; `invoke` puts it in the new optional `result.output` (protocol, max 64 KiB). Used by `clipboard.to-phone` (clipboard text) and `scripts.run` (first 4 KB of stdout). The deck does not show it yet: it needs a result sheet with "copy on phone" (`navigator.clipboard.writeText`), and its 5s `INVOKE_TIMEOUT_MS` is shorter than the 60s script timeout.
- **Screenshot + paste use 02's keys (07):** `system.screenshot` tries `org.gnome.Shell.Screenshot` via `gdbus` and falls back to `sendCombo('Print' | 'Shift+Print')`; `clipboard.paste` is `wl-copy` (stdin) + `sendCombo('Ctrl+V' | 'Ctrl+Shift+V')`. This branch merges `feat/core-connectors-02` for that.
- **`execTool()` (05):** `src/system/tools.ts` wraps `ctx.exec`; a missing binary (ENOENT) becomes `ConnectorError('<cmd> is not installed')`.
- **Keys (02):** `connectors/keys/keymap.ts` (friendly names → Linux event codes, case-insensitive, US layout; `parseCombo`, `comboArgs`, `keyCode`) and `connectors/keys/ydotool.ts`, the shared helper for keys, clipboard and the 05/05 trackpad: `sendCombo(ctx, 'Ctrl+Shift+T' | codes[])`, `typeText(ctx, text)` (stdin via `ydotool type --file -`), `runYdotool(ctx, args, {input?, timeoutMs?})` for anything else (mouse). Each checks the socket first (`$YDOTOOL_SOCKET`, else `$XDG_RUNTIME_DIR/.ydotool_socket`) and throws `ConnectorError('ydotoold not running')` if it isn't a socket; a missing binary becomes `ydotool not installed`. `YDOTOOL_SOCKET` is always passed in `env`. Combos: 1–6 keys joined by `+`, no repeats, pressed in order and released in reverse.
- **Install (02):** `scripts/install.sh` (idempotent; asks for sudo only for dnf, udev, `usermod`, `modprobe`) + `scripts/systemd/ydotoold.service` (user unit, `--socket-path=%t/.ydotool_socket --socket-perm=0600`). If the user was just added to `input`, the unit is enabled but not started until the next login.

## Adding a connector (for 02–07)
1. Create `apps/daemon/src/connectors/<area>-<action>.connector.ts` (or `<area>/<action>.connector.ts`).
2. `export const x = defineConnector({ id: 'area.action', title, category, icon, description, params: z.strictObject({...}), options?: { field: async (ctx) => [{value, label}] }, run: async (params, ctx) => { await ctx.exec('cmd', ['arg']) } })`. Field labels via `.describe()`, pickers via `.meta({ widget: 'app-picker' })` (the allowed widgets are `Widget` in `packages/protocol/src/catalog.ts`; add one there if needed).
3. Put tests next to it as `<name>.connector.test.ts` and mock `execa` (see `web-open.connector.test.ts`). Nothing else to edit.

## Out of scope, planned for
- Window focus and workspace connectors need the GNOME extension (04/03).
- Slider-bound connectors (volume, brightness, scroll) get continuous input in 05/04. Here they take a fixed step or value.
- Per-app key presets ("VS Code: command palette") can be added later as starter tiles; they don't need new connectors.

## Branches
- Feature branch: `feat/core-connectors`. Each sub-feature gets its own branch and a PR into it. One PR merges it into `main` at the end.
