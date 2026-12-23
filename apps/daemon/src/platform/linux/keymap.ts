import { parseKeys } from '../../connectors/keys/names.js';

/**
 * Main key names (connectors/keys/names.ts) → Linux input event codes
 * (`linux/input-event-codes.h`), the numbers `ydotool key <code>:<0|1>` expects.
 */

// prettier-ignore
const NAMED: Record<string, number> = {
  leftctrl: 29, rightctrl: 97, leftshift: 42, rightshift: 54, leftalt: 56, rightalt: 100,
  leftsuper: 125, rightsuper: 126,

  // Editing / navigation.
  esc: 1, backspace: 14, tab: 15, enter: 28, space: 57, capslock: 58, menu: 127,
  printscreen: 99, scrolllock: 70, pause: 119, insert: 110, delete: 111,
  home: 102, end: 107, pageup: 104, pagedown: 109, up: 103, down: 108, left: 105, right: 106,

  // Punctuation.
  minus: 12, equal: 13, leftbracket: 26, rightbracket: 27, semicolon: 39, apostrophe: 40,
  grave: 41, backslash: 43, comma: 51, period: 52, slash: 53,

  // Media.
  mute: 113, volumedown: 114, volumeup: 115,
  playpause: 164, nexttrack: 163, prevtrack: 165, stop: 166,
};

const LETTERS = 'qwertyuiop|asdfghjkl|zxcvbnm';
const LETTER_ROW_START = [16, 30, 44];

function build(): Map<string, number> {
  const m = new Map<string, number>(Object.entries(NAMED));
  LETTERS.split('|').forEach((row, r) => {
    [...row].forEach((ch, i) => m.set(ch, LETTER_ROW_START[r]! + i));
  });
  // 1..9 → 2..10, 0 → 11.
  for (let d = 1; d <= 9; d++) m.set(String(d), d + 1);
  m.set('0', 11);
  // F1–F10 → 59–68, F11 → 87, F12 → 88, F13–F24 → 183–194.
  for (let f = 1; f <= 10; f++) m.set(`f${f}`, 58 + f);
  m.set('f11', 87);
  m.set('f12', 88);
  for (let f = 13; f <= 24; f++) m.set(`f${f}`, 170 + f);
  return m;
}

/** Linux event code of every main key name. */
export const KEY_CODES: ReadonlyMap<string, number> = build();

export type ParsedCombo = { ok: true; codes: number[] } | { ok: false; error: string };

/** `Ctrl+Shift+T` → `[29, 42, 20]`. Keys are pressed in the order written. */
export function parseCombo(combo: string): ParsedCombo {
  const r = parseKeys(combo);
  return r.ok ? { ok: true, codes: r.keys.map((k) => KEY_CODES.get(k)!) } : r;
}

/** `[29, 42, 20]` → `['29:1','42:1','20:1','20:0','42:0','29:0']`: press in order, release in reverse. */
export function comboArgs(codes: readonly number[]): string[] {
  return [...codes.map((c) => `${c}:1`), ...[...codes].reverse().map((c) => `${c}:0`)];
}
