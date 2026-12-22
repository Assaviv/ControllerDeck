# 05 – PWA shell

## Goal
An installable, full-screen deck app. It keeps the screen awake, vibrates on press and reconnects by itself.

## Implementation
1. `apps/deck/`: Vite + React + TS. Styling with Tailwind. `vite-plugin-pwa`, whose manifest sets `name`, `display: fullscreen`, `orientation: any` (portrait and landscape; changed from portrait on 2026-12-20), `theme_color`, and icons (192/512 plus maskable). The service worker precaches the app shell.
2. `src/net/socket.ts`: a WebSocket client with reconnect (exponential backoff capped at 5s, and an immediate retry on `visibilitychange` → visible) and a typed `send(msg: ClientMessage)`. A cable pulled out isn't always reported, so after 5 s without a message it invokes `deck.probe`, a connector that doesn't exist: the daemon refuses it at once. No answer within 3 s counts as disconnected.
   - The `invoke` helper returns a promise that settles on the `result` with the same `reqId`, or rejects after a 5s timeout.
3. `src/ui/ConnectionBadge.tsx`: shows connected, connecting or "plug in the cable".
4. `src/device/haptics.ts`: `tap()` = `navigator.vibrate(15)`, `error()` = `[40, 60, 40]`, plus a "Vibration" on/off setting.
5. `src/device/wakelock.ts`: `navigator.wakeLock.request('screen')` while the setting is on, requested again on `visibilitychange`.
6. `src/ui/Grid.tsx`: a CSS grid that renders a hard-coded tile list for now. A press gives `tap()` immediately, then flashes green or red when the result arrives.
7. Settings sheet (gear icon): vibration, keep screen awake, full-screen toggle (`requestFullscreen`).

## Scope Limits
- No builder or editing (03). The tiles are hard-coded.
- The add-on registry comes in 05/01. For now a plain Button component is enough.

## Dependencies
- `react`, `react-dom`, `vite`, `vite-plugin-pwa`, `tailwindcss`, `lucide-react`.

## Check When Done
- [ ] Over the cable, Chrome shows "Install app". The installed app opens full-screen.
- [ ] The screen stays on with "keep awake" enabled (wait longer than the phone's screen timeout).
- [ ] A press vibrates. Unplugging the cable shows the badge, and replugging reconnects in under 5s.
- [ ] Lighthouse PWA "installable" check passes.
