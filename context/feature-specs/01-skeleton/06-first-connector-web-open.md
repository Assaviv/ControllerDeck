# 06 – First connector: `web.open`

## Goal
Prove the whole path works: a tile on the phone opens a URL in the PC's default browser.

## Implementation
1. `apps/daemon/src/connectors/web-open.ts`:
   - params `z.object({ url: z.string().url().refine(u => /^https?:/.test(u)) })`
   - run: `execa('gio', ['open', url])`, never through a shell.
2. `src/invoke.ts`: on an authenticated `invoke{reqId, connector:'web.open', params}`, validate the params and run the connector. Reply `result{reqId, ok}`, or `ok:false, error` with a short message.
   - Keep a simple `Map<id, connector>`. 02-core-connectors/01 replaces it with the real framework, so keep the shape `defineConnector`-like.
3. Deck: the hard-coded tile "Google" → `{connector:'web.open', params:{url:'https://www.google.com'}}`.
4. Rate-limit: at most 20 invokes per second per socket (a token bucket). Extra invokes get `ok:false, error:'rate_limited'`.

## Scope Limits
- Only this one connector. There is no catalog message yet.

## Dependencies
- None new.

## Check When Done
- [ ] Pressing the tile on the phone opens google.com on the PC, and the tile flashes green.
- [ ] `invoke` with `url: 'file:///etc/passwd'` or `'javascript:…'` gets `ok:false`.
- [ ] A unit test asserts that execa is called with an argv array and no `shell` option.
- [ ] All of the end-to-end checks in the [PLAN verification](../../PLAN.md#verification) steps 1–2 pass.
