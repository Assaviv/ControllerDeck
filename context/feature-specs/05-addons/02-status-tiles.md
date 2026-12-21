# 02 – Status tiles + providers

## Goal
Tiles that show live PC state (clock, CPU/RAM, now playing, git branch, active window). They can still have a tap action.

## Implementation
1. Protocol: `state.subscribe{keys[]}`, `state.unsubscribe{keys[]}`, `state.patch{key, value}`. Keys are typed: `clock`, `sys.cpu`, `sys.mem`, `media.nowPlaying`, `git:<repoId>`, `window.active`, `volume`, `claude.status`.
2. `apps/daemon/src/status/`:
   - The provider interface is `{key pattern, start(emit), stop()}`. Reference counting means a provider runs only while subscribed.
   - `sys`: `/proc/stat` and `/proc/meminfo` every 2s.
   - `media`: `playerctl metadata --follow --format …`.
   - `git`: for repo folders configured in the tile props, `git -C dir status --porcelain=v2 --branch` every 5s, plus an `fs.watch` on `.git/HEAD`.
   - `window.active`: from 04-gnome-extension/02.
   - `volume`: `wpctl` every 2s, or a PipeWire event later.
3. Deck: `tiles/status/`.
   - Props: `{ source: key, format: enum[text, big-number, bar], label }`, plus an optional tap action.
   - Render through `useStateKey(key)`.
4. Editor: a source picker with source-specific fields (the repo folder for git).

## Scope Limits
- No historical graphs.

## Dependencies
- None new.

## Check When Done
- [ ] CPU, RAM, clock and now-playing update live on the phone.
- [ ] A git tile shows the branch and a dirty marker, and changes when the branch is switched.
- [ ] With no status tiles visible, no provider processes are running (`ps`).

## Notes (as built)
- **Contract** `packages/protocol/src/status.ts`: keys `sys.cpu`, `sys.mem`, `media.nowPlaying`, `volume`, `git:<abs dir>`; one value schema per key (`stateValueSchema`); `state.subscribe`/`state.unsubscribe{keys}` (max 32) and `state.patch{key,value}`. `StatusProps = {source, format (text|big-number|bar, default text), repo?}`, `repo` required for and only allowed with `git`. `clock` and `window.active` are deck-local (phone clock, the existing `context` message), never subscribed. `claude.status` is left for 03.
- **Git allow-list:** a socket may subscribe to `git:<dir>` only if a status tile in the current config names `dir` (`gitDirsInConfig`); else `error{code:'state.forbidden'}`. A config change that removes the tile drops those subscriptions and stops the provider. Other errors: `state.limit` (32 keys), `state.unknown`.
- **Daemon** `apps/daemon/src/status/`: `StatusHub` refcounts per key (start on first subscriber, stop on last / socket close, cache cleared on stop), sends the cached value on subscribe, validates every value, patches only on change. Providers: cpu (`/proc/stat` delta, 2s; first value ~2s after subscribing), mem (`/proc/meminfo`, 2s, rounded to 1 MiB), media (one `playerctl metadata --follow` child; missing playerctl → null once, other exits back off 5s→60s), volume (`wpctl get-volume`, 2s), git (`git -c core.fsmonitor=false -C dir status --porcelain=v2 --branch` every 5s with `GIT_OPTIONAL_LOCKS=0`, plus a watch on `.git/` filtered to HEAD, since checkout replaces HEAD by rename). `exec.ts` gained `follow()` for long-running argv-only children.
- **Deck:** `state/status.ts` refcounts keys across tiles and sends the diff at most once per tick, resubscribes after every `hello.ok`, accepts patches only for subscribed keys, clears values on disconnect. `useStateKey` subscribes only when the tile is on the shown page (`PageVisible` context from `PageDeck`) and the app is visible; edit-mode previews never subscribe. `tiles/status/` (default 2×1, min 1×1, starts as CPU text with no label). Button's press logic moved to `tiles/usePress.ts`, shared by both. Add-ons set their own starting label (`newLabel`).
- **Known:** while swiping, the incoming page shows "—" until it settles and subscribes. The inspector preview dims a status tile without an action (button styling).

## Check When Done (as built)
- [x] Values update live (tests: daemon `status/*.test.ts`, deck `state/status.test.ts`, `tiles/status/status.test.tsx`; phone check in TESTING.md "05/02")
- [x] Git branch, dirty marker, ahead/behind; refresh on branch switch (tests: `status/git.test.ts`; phone check pending)
- [x] No providers without visible subscribers (tests: hub refcount, deck visible-page-only; `ps` check in TESTING.md "05/02")
