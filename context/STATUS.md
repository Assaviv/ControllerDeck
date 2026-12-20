# ControllerDeck — status

High-level plan: [PLAN.md](PLAN.md). Each feature has its own folder under [feature-specs/](feature-specs/). The folder holds a `STATUS.md` with one row per sub-feature, plus one spec file per sub-feature.

| # | Feature | Milestone goal | Depends on | Status |
|---|---|---|---|---|
| 01 | [Skeleton](feature-specs/01-skeleton/STATUS.md) | Phone over USB → paired → one tile opens a URL on the PC | – | 🟨 Code and tests done; on-phone checks pending |
| 02 | [Core connectors](feature-specs/02-core-connectors/STATUS.md) | Keys, apps, terminal, Claude Code, search, media, sequence | 01 | ⬜ Not started |
| 03 | [Builder](feature-specs/03-builder/STATUS.md) | Build and edit tiles on the phone or PC from the catalog | 01, 02/01 | ⬜ Not started |
| 04 | [GNOME extension](feature-specs/04-gnome-extension/STATUS.md) | Window control and switching pages by the active app | 02/01, 03/01 | ⬜ Not started |
| 05 | [Add-ons](feature-specs/05-addons/STATUS.md) | Status tiles, Claude Code hooks, sliders, trackpad, keyboard, folders | 03 | ⬜ Not started |

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## Fixed decisions
- **Android only.** The phone connects over a USB cable through `adb reverse`, and the daemon binds to `127.0.0.1:7420` only.
- **PWA**, opened at `http://localhost:7420`, which Chrome treats as a secure page. It uses Wake Lock, `navigator.vibrate` and full-screen display.
- **TypeScript everywhere.** The daemon is Node 22 + Fastify. The deck is React + Vite. Shared zod schemas live in `packages/protocol`.
- **One machine:** Fedora, GNOME, Wayland. A GNOME Shell extension is part of v1.
- **Catalog-only execution.** The phone sends `{connector, params}`, the daemon validates them with zod, and processes are spawned from argv with `shell: false`. Nothing runs from free-hand shell text.
- **Every tile type is an add-on** placed on the grid by the user.
- The builder runs on both the phone and the PC browser. The config lives on the PC.
- Pre-production: no backward-compatibility code for config or protocol versions until v1 ships.
