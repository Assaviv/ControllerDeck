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
- `ajv`, `ajv-formats`.

## Check When Done
- [ ] Every connector from 02 can be configured through the UI alone.
- [ ] The key-combo widget produces `Ctrl+Shift+T`. The app picker lists apps with their icons.
- [ ] A sequence of 3 steps can be built, reordered, tested and saved.
- [ ] Invalid input shows inline errors, and Save is disabled.
