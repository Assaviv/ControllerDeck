# 01 – Skeleton — status

The smallest end-to-end path. The phone is plugged in over USB, the tunnel comes up by itself, the phone pairs with a code, and pressing one tile opens a URL on the PC.

| # | Sub-feature | Layer | Depends on | Status | PR |
|---|---|---|---|---|---|
| 01 | [Monorepo + protocol package](01-monorepo-and-protocol.md) | Protocol | – | ✅ Done | |
| 02 | [Daemon server + loopback security](02-daemon-server-security.md) | Daemon | 01 | ✅ Done | |
| 03 | [adb auto-reverse](03-adb-auto-reverse.md) | Daemon | 02 | 🟨 Code + tests done; phone check pending | |
| 04 | [Pairing + token auth](04-pairing-and-token-auth.md) | Protocol + Daemon + Deck | 02, 05 | 🟨 Code + tests done; phone check pending | |
| 05 | [PWA shell](05-pwa-shell.md) | Deck | 01 | 🟨 Code done; phone checks pending | |
| 06 | [First connector: `web.open`](06-first-connector-web-open.md) | Daemon + Deck | 04 | 🟨 Code + tests done; phone check pending | |

02 and 05 can run in parallel after 01 because they touch separate folders (`apps/daemon/`, `apps/deck/`). 03 can run in parallel with 05.

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## Key decisions
- **Port 7420, loopback only.** The phone reaches it through `adb reverse tcp:7420 tcp:7420`. Nothing listens on the LAN.
- **Trust chain:** USB-debugging RSA authorization, then a 6-digit pairing code shown in a PC notification, then a 256-bit device token. The token is stored hashed on the PC.
- **Host/Origin allow-list** (`localhost:7420`, `127.0.0.1:7420`). It blocks DNS rebinding and other browser tabs on the PC.
- **One WebSocket per client.** Messages are JSON, versioned by the `v` field in `hello`, and validated with zod on both ends.
- The daemon serves the built PWA itself (`@fastify/static`), so the phone needs nothing else.

## Out of scope, planned for
- The connector framework and catalog (02-core-connectors/01). In 06, `web.open` is hard-wired the same way it will later be registered.
- The config file and the builder (03). The skeleton's single tile is hard-coded in the deck.
- Bluetooth as a second connection ([06](../06-bluetooth/STATUS.md)).
- Wi-Fi connection and iOS. These are not planned.

## Implementation notes
- All six sub-features are implemented on `feat/skeleton` as one commit each. The per-sub-feature branches and PRs were not used.
- The unticked "Check When Done" boxes need the physical phone: PWA install, wake lock, vibration, pairing through the notification, tapping the tile, and `adb reverse --list` with a phone plugged in.
- Toolchain: Node 22 is pinned in `mise.toml` and `.nvmrc`. pnpm 12 runs via corepack. TypeScript is held at 6.0 because typescript-eslint does not support TS 7 yet.

## Branches
- Feature branch: `feat/skeleton`. It holds these specs.
- Each sub-feature gets its own branch from the feature branch, and a PR **into `feat/skeleton`**.
- When every sub-feature is done, one PR merges `feat/skeleton` into `main`.
