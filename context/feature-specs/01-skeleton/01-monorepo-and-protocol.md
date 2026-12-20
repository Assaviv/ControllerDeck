# 01 – Monorepo + protocol package

## Goal
Set up the repository and a typed, versioned message contract that the daemon and the deck both import.

## Implementation
1. `git init`, plus a `.gitignore` covering node_modules, dist and `.env*`. Create `main` and the `feat/skeleton` branch. Commit `context/`.
2. Root: `package.json` (private, `packageManager: pnpm`), `pnpm-workspace.yaml` (`apps/*`, `packages/*`), `tsconfig.base.json` (strict, ES2022, `moduleResolution: bundler`), `.nvmrc` / mise pin for Node 22, and Prettier + ESLint (flat config).
3. `packages/protocol/` (`@controllerdeck/protocol`):
   - `src/messages.ts`: zod schemas for `hello`, `hello.ok`, `pair.request`, `pair.confirm`, `pair.ok`, `invoke`, `result` and `error`. Build a discriminated union on `type` for each direction: `ClientMessage` and `ServerMessage`.
   - `src/version.ts`: `PROTOCOL_VERSION = 1`.
   - `src/index.ts`: export the schemas and the inferred types.
   - Leave stubs for the later messages (`state.patch`, `context`, `config.*`, `catalog`, `input.*`, `slider.set`) as `// TODO feature 0x`. Only the skeleton's messages get schemas now.
4. `vitest` at the root. Add `packages/protocol/src/messages.test.ts`: valid messages parse, and unknown `type` or extra fields are rejected (`.strict()`).

## Scope Limits
- No daemon or deck code. The empty `apps/daemon` and `apps/deck` folders are created by 02 and 05.
- No config schema yet (03/01).

## Dependencies
- `zod`, `typescript`, `vitest`, `eslint`, `prettier`, `pnpm`.

## Check When Done
- [ ] `pnpm install && pnpm -r build && pnpm test` passes.
- [ ] `import { ClientMessage } from '@controllerdeck/protocol'` type-checks from a workspace package.
- [ ] The repo is a git repository on `feat/skeleton` with `context/` committed.
