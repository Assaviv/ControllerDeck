# 05 – Media + volume

## Goal
Media control (play/pause, next, previous) and system volume (up, down, mute, set).

## Implementation
1. `media.control`: params `{ action: enum[play-pause, next, previous, stop], player?: string }` → `playerctl [-p player] <action>`. The options provider for `player` comes from `playerctl -l`.
2. `audio.volume`: params `{ mode: enum[up, down, set, mute-toggle], step?: 1–20 (default 5), value?: 0–100 }` → `wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ 5%+`, or `set-mute … toggle`.
3. `audio.mic-mute` (the framework's id regex forbids camelCase, so not `audio.micMute`): `wpctl set-mute @DEFAULT_AUDIO_SOURCE@ toggle`.
4. `src/system/volume.ts`: `getVolume()` parses `wpctl get-volume`. It is used later by the slider (05/04) and the status tiles (05/02).

## Scope Limits
- No now-playing display (05/02).
- No continuous slider (05/04).

## Dependencies
- System: `playerctl`, `wireplumber` (`wpctl`).

## Check When Done
- [ ] (manual; needs `sudo dnf install playerctl`) Play/pause toggles Spotify or a YouTube tab in the browser.
- [ ] (manual) Volume up/down/mute changes the GNOME volume OSD.
- [x] A volume `value` above 100 is rejected (unit test).
