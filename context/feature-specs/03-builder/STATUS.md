# 03 – Builder — status

The editing screens that make the deck programmable. They work on the phone (long-press → edit mode) and in the PC browser at `localhost:7420`. Everything is built from the connector catalog, with no free-hand commands.

| # | Sub-feature | Layer | Depends on | Status | PR |
|---|---|---|---|---|---|
| 01 | [Config store](01-config-store.md) | Protocol + Daemon | 01-skeleton | ✅ Done | `integration` |
| 02 | [Config sync](02-config-sync.md) | Protocol + Daemon + Deck | 01 | ✅ Done (live sync confirmed on the phone) | `main` |
| 03 | [Grid editor](03-grid-editor.md) | Deck | 02 | ✅ Done (confirmed on the phone) | `main` |
| 04 | [Tile inspector](04-tile-inspector.md) | Deck | 03 | 🟨 Implemented, tests green; phone/PC check pending | `main` |
| 05 | [Action picker + schema forms](05-action-picker-schema-forms.md) | Deck + Daemon | 04, 02-core-connectors/01 | 🟨 Implemented, tests green; phone/PC check pending | `main` |
| 06 | [Profiles, pages, starter profile](06-profiles-pages-starter.md) | Deck + Daemon | 03 | 🟨 Implemented, tests green; phone check pending | `main` |
| 07 | [PC layout + devices + import/export](07-pc-layout-and-devices.md) | Deck + Daemon | 04 | 🟨 Implemented, tests green; phone/PC check pending | `feat/pc-builder` |

05, 06 and 07 can run in parallel after 04. 06 can start right after 03.

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## Key decisions
- **The config lives on the PC** (`~/.config/controllerdeck/config.json`). Clients hold a copy and send whole-config `put`s with an optimistic `rev`. It is a single-user tool, so there is no merge logic.
- **The same React app runs in two modes**: deck (play) and edit. The layout adapts to the screen: phone = bottom sheets, PC = side panels.
- **Forms are generated from JSON Schema** (catalog), plus a small set of custom widgets (`app-picker`, `script-picker`, `key-combo`, `folder`, `sequence`). Client validation uses zod 4's `z.fromJSONSchema` on the same schema (no Ajv).
- **Tile colours are automatic** (`apps/deck/src/ui/colors.ts`): from the connector (and a few params), unless the tile has its own `color`. Feedback flashes keep the colour.
- **Tiles reference actions by value** (`{connector, params}`), and the phone invokes by `tileId`. The daemon resolves the action from its own config, so the phone can't run anything it didn't save through validation.
- Every `config.put` is validated with zod, and each tile action against its connector's schema, before it is saved.

## Out of scope, planned for
- Context rules UI (04/04) and add-on tile editors (05). This feature provides the inspector slot they plug into.
- Undo in the UI beyond "restore previous version" from the history.
- Sharing or marketplace for profiles.

## Branches
- Feature branch: `feat/builder`. Each sub-feature gets its own branch and a PR into it. One PR merges it into `main` at the end.
