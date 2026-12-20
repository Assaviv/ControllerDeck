# 04 – Pairing + token auth

## Goal
Only a phone the user has paired can send commands. Other local processes and browser tabs cannot, even if they reach port 7420.

## Implementation
1. Protocol: complete `hello{v, token?}`, `hello.ok{deviceId}`, `pair.request{deviceName}`, `pair.confirm{code}`, `pair.ok{token, deviceId}` and `auth.failed`.
2. `apps/daemon/src/auth/pairing.ts`:
   - On `pair.request`, generate a 6-digit code (`crypto.randomInt`) and show it with `notify-send -u critical 'ControllerDeck pairing' 'Code: 123456'`.
   - The code is valid for 120s. After 5 wrong attempts it is cancelled.
   - Only one pairing can be pending at a time.
3. On a correct code, generate a token (`crypto.randomBytes(32)`, base64url). Save `{deviceId, name, sha256(token), createdAt, lastSeen}` to `~/.config/controllerdeck/devices.json` (mode 0600, atomic write). Return the token once.
4. `src/auth/session.ts`: a socket is unauthenticated until `hello` carries a token whose hash matches (compare with `crypto.timingSafeEqual`). Before then, only `hello` and `pair.*` are accepted; anything else closes the socket with code 4401.
5. `revokeDevice(deviceId)` API, used by 03/07.
6. Deck: `src/net/auth.ts` keeps the token in IndexedDB (`idb-keyval`) and sends `hello` on connect. On `auth.failed` or when there is no token, it shows the pairing screen (device name field + code input).

## Scope Limits
- No user accounts or passwords. The token is per device.
- The revoke UI comes in 03/07; here it is only a function plus a test.

## Dependencies
- `idb-keyval` (deck).

## Check When Done
- [ ] A fresh phone pairs with the notification code. After a reload it connects without asking again.
- [ ] `websocat ws://localhost:7420/ws` with no token cannot `invoke` (close code 4401).
- [ ] A wrong code 5 times cancels the pairing. An expired code is rejected.
- [ ] `devices.json` contains no plaintext token and has mode 0600.
