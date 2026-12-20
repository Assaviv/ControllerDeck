# 06 – Sequence

## Goal
One tile runs several connector steps in order, e.g. "open terminal → wait 500ms → type `pnpm dev` → Enter":

```json
{ "connector": "flow.sequence", "params": { "steps": [
  { "connector": "terminal.new", "params": { "cwd": "~/Repositories/Controller/ControllerDeck" } },
  { "delayMs": 800 },
  { "connector": "keys.type", "params": { "text": "pnpm dev" } },
  { "connector": "keys.combo", "params": { "combo": "Enter" } }
] } }
```

## Implementation
1. `flow.sequence`: params `{ steps: Array<{connector, params} | {delayMs: 0–10000}>, max 20, stopOnError: boolean = true }`.
2. Validation is recursive: every step's params are validated against its connector's schema at invoke time, before any step runs. A nested `flow.sequence` is allowed only to depth 2.
3. Run the steps one after another. The result is `ok` only if every step succeeded. The error says which step failed (`step 3: ydotoold not running`).
4. Only one sequence can run per tile at a time (lock key `tile:<tileId>`; direct connector invokes lock on the action). A second press while it runs gets `ok:false, error:'busy'`.

## Scope Limits
- No branching or variables. The builder UI for steps is in 03/05.

## Dependencies
- None.

## Check When Done
- [ ] The example sequence above works from the phone. (Tested with mocks; manual test needs 03's terminal connector and a running ydotoold.)
- [x] A sequence with an invalid step fails before running anything.
- [x] Depth and step limits are enforced (tested).
