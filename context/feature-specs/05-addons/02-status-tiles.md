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
