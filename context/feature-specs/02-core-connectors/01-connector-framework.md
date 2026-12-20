# 01 – Connector framework + catalog

## Goal
One place to define connectors. The daemon validates and runs them, and clients receive a catalog that describes them.

## Implementation
1. `packages/protocol/src/catalog.ts`: `CatalogEntry {id, title, category, icon, description, paramsSchema: JSONSchema}`, the `catalog` message, `catalog.options{connector, field}` → `catalog.options.result{items:[{value,label,icon?}]}`, and `invoke{reqId, connector, params} | invoke{reqId, tileId}`.
2. `apps/daemon/src/connectors/define.ts`: the `defineConnector()` helper with full type inference from the zod params.
3. `src/connectors/context.ts`: the `ctx` object given to `run`:
   - `exec(cmd, args, opts?)`: execa with `shell: false`, a 10s timeout, and a log line
   - `open(target)`
   - `notify(text)`
   - `promptOnPhone()`, a stub filled in by 04
   - `log`
4. `src/connectors/registry.ts`: auto-registers every module in `connectors/`. Duplicate ids throw at startup.
5. Replace the skeleton's ad-hoc map:
   - `invoke` looks up the connector, runs `safeParse`, calls `run` and returns `result`.
   - Errors return a short string; the stack goes to the log only.
   - `invoke{tileId}` resolves the tile action from config (wired when 03/01 lands; until then it returns `ok:false`).
6. Send `catalog` right after `hello.ok`.

## Scope Limits
- No UI. The builder uses the catalog in 03/05.

## Dependencies
- None new: zod 4's built-in `z.toJSONSchema` replaces `zod-to-json-schema`.

## Check When Done
- [x] `web.open` is migrated to `defineConnector` and still works end to end.
- [x] Tests: an unknown connector → `ok:false`. Bad params → `ok:false` with the zod issue path. `ctx.exec` never receives `shell:true` (guarded and asserted).
- [x] The catalog message lists `web.open` with a valid JSON Schema.
