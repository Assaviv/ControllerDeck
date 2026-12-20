# 02 – Daemon server + loopback security

## Goal
A Fastify daemon on `127.0.0.1:7420` serves the PWA and a WebSocket endpoint. It rejects anything that does not come from an allowed Host/Origin.

## Implementation
1. `apps/daemon/` (`@controllerdeck/daemon`): `src/main.ts` and `src/server.ts` (a `buildServer()` factory for tests), logging with `pino`.
2. `app.listen({ host: '127.0.0.1', port: 7420 })`. Allow the port to be overridden with `CONTROLLERDECK_PORT`, but never the host.
3. `src/security/host-origin.ts`: an `onRequest` hook.
   - It returns 403 unless `Host` is `localhost:7420` or `127.0.0.1:7420`.
   - On the WebSocket upgrade and on non-GET HTTP requests, `Origin` must be absent or `http://localhost:7420` / `http://127.0.0.1:7420`.
4. `@fastify/websocket` route `/ws`: parse every frame with `ClientMessage`. On a parse failure, send `error` and close with code 1008. Answer frames from unauthenticated sockets with only the pairing and hello messages; 04 adds the actual auth.
5. `@fastify/static` serves `apps/deck/dist` at `/`, with an SPA fallback to `index.html`.
6. `src/paths.ts`: the XDG config dir `~/.config/controllerdeck/` (created with mode 0700).
7. Systemd user unit `scripts/systemd/controllerdeck.service` (`ExecStart=node …/dist/main.js`, `Restart=on-failure`). Installing it waits for `scripts/install.sh`, which grows feature by feature.

## Scope Limits
- No auth logic (04) and no adb (03).
- No connectors (06, 02-core-connectors).

## Dependencies
- `fastify`, `@fastify/websocket`, `@fastify/static`, `pino`, `tsx` (dev).

## Check When Done
- [x] `curl -H 'Host: evil.com' localhost:7420` returns 403. `curl http://<LAN-IP>:7420` cannot connect.
- [x] A WebSocket from `Origin: https://example.com` is rejected. An invalid frame gets close code 1008.
- [x] Vitest tests for the hook, using `buildServer().inject()`.
- [x] `pnpm --filter daemon dev` serves the deck's `index.html`.
