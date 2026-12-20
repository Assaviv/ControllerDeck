# 05 – Action picker + schema forms

## Goal
Choose what a tile does from the catalog, and fill in its settings through generated forms. There is no free text that gets executed.

## Implementation
1. `src/builder/ActionPicker.tsx`: categories (Keys, Apps, Terminal, Web, Media, System, Clipboard, Dev, Flow, Windows) → connectors, each with an icon, title and description, plus search.
2. `src/builder/SchemaForm.tsx`: renders a field per JSON Schema property:
   - `string` → text input
   - `enum` → select / segmented control
   - `number` with min/max → number input or slider
   - `boolean` → switch
   - `array` of objects → a repeatable group
   - The label comes from `description`, and required fields are marked.
3. Custom widgets selected through `x-widget` (from the zod `.meta`):
   - `app-picker` / `script-picker` / player list, using `catalog.options`
   - `key-combo`: tap modifier chips plus a key selector, or "record" on the PC by capturing a keydown
   - `folder`: a server-side directory browser through `catalog.options` with a path argument, limited to `$HOME`
   - `sequence`: a list of steps, each step a nested ActionPicker + SchemaForm or a delay; reorder by drag
4. Client-side validation with Ajv against the same schema, for instant errors. The server validates again on save.
5. A "Test" button runs `invoke{connector, params}` straight from the inspector. It is allowed only while editing and the device is paired.

## Scope Limits
- No custom JS or shell expressions in any field.

## Dependencies
- ~~`ajv`, `ajv-formats`~~ — not needed: zod 4's `z.fromJSONSchema` (zod was already in the bundle via the protocol; now also listed in the deck's package.json).

## Check When Done
- [ ] Every connector from 02 can be configured through the UI alone. (Every catalog form renders in tests; a manual pass over each connector is pending.)
- [ ] The key-combo widget produces `Ctrl+Shift+T` ✔ (tested). The app picker lists apps ✔, but **with letter badges, not their icons**: the daemon sends theme icon names (`org.mozilla.firefox`), which a browser can't draw. Needs a daemon route that resolves and serves theme icons.
- [ ] A sequence of 3 steps can be built, reordered, tested and saved. (Built, reordered and saved in tests, and the result passes the daemon's validation; "Test" for a sequence not yet run on the real PC.)
- [x] Invalid input shows inline errors, and Save is disabled. (`Inspector.test.tsx`)

## Implementation notes
- Files (deck): `state/catalog.ts` (stores `catalog`, `options(connector, field, path?)` over `catalog.options` with a 10s timeout), `builder/ActionPicker.tsx`, `ActionSection.tsx` (picker, form, Test, server error), `validate.ts`, `keys.ts`, `form/SchemaForm.tsx`, `form/OptionsField.tsx`, `form/KeyComboField.tsx`, `form/FolderField.tsx`, `form/SequenceField.tsx`, `form/ui.tsx`.
- Field choice: `x-widget` first (`sequence`, `key-combo`, `folder`, `app-picker`/`script-picker`), then any field in `optionFields` (e.g. `media.control.player`) → options list; `enum` → segmented buttons (≤4 short options) or a select; optional enums without a default get "None"; `boolean` → switch; `integer`/`number` → number box with min/max; `string` → text box (textarea at maxLength ≥1000, URL keyboard for `format: uri`). Empty optional fields are removed from params. Defaults are written into params on pick; a required array (sequence steps) starts as `[]`.
- Picking an action on a tile named "New" (or unnamed) also sets the label to the action title and, without an icon, the action icon.
- Validation (`validateParams`): zod `fromJSONSchema` per connector (cached) + required-empty strings + key-combo key names (`keys.ts` mirrors the daemon keymap) + sequence steps against their own connectors. Messages are plain language ("Required", "Enter a full web address…", "Add at least one step"). Not covered on the client (daemon only): folder existence, `window.switch-workspace` "workspace or direction", nested sequences (the step picker hides Sequence).
- Save is blocked while `invalidTiles(draft)` is non-empty (only computed once the catalog arrived). Invalid tiles get a red outline + "!" in the grid; the bar names the first one. A `config.invalid` of the form `tile <id>: …` marks that tile and shows the message in its inspector.
- Test: `socket.invoke(connector, params, invokeTimeoutMs(action))` with the current (unsaved) params; tap vibration, error vibration, ok/err flash, output sheet for `result.output`, neutral on a cancelled prompt. Disabled while the form is invalid.
- Key combo: modifiers always written first in the order Ctrl, Alt, Shift, Super; modifier-only combos allowed (e.g. `Super`). "Record from my keyboard" appears only when a fine pointer exists (PC) and maps `KeyboardEvent.code`; Chrome reserves some shortcuts (Ctrl+T/W/N) and never delivers them.
- Folder browser (done, small): `catalog.options{connector, field, path}` — `path` is accepted only for fields with `x-widget: folder` (`not_a_folder_field` otherwise). `listHomeSubfolders()` in `connectors/files/home-folder.ts` reuses `resolveHomeFolder` (realpath, inside `$HOME`, directory), skips hidden folders and symlinks leading outside `$HOME`, returns ≤500 `{value: '~/…', label}` sorted by name. Saved values stay `~/…`.
- Sequence editor: steps are cards with ↑/↓/remove; "Add action" opens an inline picker for that step; "Add wait" adds 500 ms (quick picks 100 ms–2 s). Max 20 steps.
- Tests: `builder/Inspector.test.tsx` (forms from the real catalog snapshot, defaults, pickers via mocked `catalog.options`, folder browser, validation + blocked Save, key combo, sequence build/reorder/save, Test invoke, server error on a tile), `ui/colors.test.ts`, `ui/Grid.test.tsx` (flash keeps colour), daemon `connectors/catalog-snapshot.test.ts` (fixture = live catalog; folder browsing; the builder's sequence passes `validateAction`), `files/home-folder.test.ts`. Fixture: `apps/deck/src/builder/fixtures/catalog.json` — regenerate when a connector schema changes (the daemon test fails and says so).
