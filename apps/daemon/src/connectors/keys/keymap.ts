/**
 * Friendly key names → Linux input event codes (`linux/input-event-codes.h`),
 * the numbers `ydotool key <code>:<0|1>` expects. Lookup is case-insensitive.
 * US layout only.
 */

// prettier-ignore
const NAMED: Record<string, number> = {
  // Modifiers (left-hand by default).
  ctrl: 29, control: 29, leftctrl: 29, rightctrl: 97,
  shift: 42, leftshift: 42, rightshift: 54,
  alt: 56, leftalt: 56, rightalt: 100, altgr: 100,
  super: 125, meta: 125, win: 125, cmd: 125, leftsuper: 125, rightsuper: 126,

  // Editing / navigation.
  esc: 1, escape: 1,
  backspace: 14,
  tab: 15,
  enter: 28, return: 28,
  space: 57,
  capslock: 58,
  menu: 127,
  printscreen: 99, print: 99, sysrq: 99,
  scrolllock: 70,
  pause: 119,
  insert: 110, ins: 110,
  delete: 111, del: 111,
  home: 102,
  end: 107,
  pageup: 104, pgup: 104,
  pagedown: 109, pgdn: 109,
  up: 103, down: 108, left: 105, right: 106,

  // Punctuation by name (US layout).
  minus: 12, equal: 13, equals: 13,
  leftbracket: 26, rightbracket: 27,
  semicolon: 39, apostrophe: 40, quote: 40,
  grave: 41, backtick: 41,
  backslash: 43,
  comma: 51, period: 52, dot: 52, slash: 53,

  // Media.
  mute: 113, volumedown: 114, volumeup: 115,
  playpause: 164, nexttrack: 163, prevtrack: 165, stop: 166,
};

/** Single printable characters (except `+`, the separator). */
// prettier-ignore
const CHARS: Record<string, number> = {
  '-': 12, '=': 13, '[': 26, ']': 27, ';': 39, "'": 40, '`': 41, '\\': 43,
  ',': 51, '.': 52, '/': 53,
};

const LETTERS = 'qwertyuiop|asdfghjkl|zxcvbnm';
const LETTER_ROW_START = [16, 30, 44];

function build(): Map<string, number> {
  const m = new Map<string, number>(Object.entries(NAMED));
  for (const [ch, code] of Object.entries(CHARS)) m.set(ch, code);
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

const KEYMAP: ReadonlyMap<string, number> = build();

/** Linux event code for a friendly key name, or undefined. */
export function keyCode(name: string): number | undefined {
  return KEYMAP.get(name.trim().toLowerCase());
}

export const MAX_COMBO_KEYS = 6;

export type ParsedCombo = { ok: true; codes: number[] } | { ok: false; error: string };

/** `Ctrl+Shift+T` → `[29, 42, 20]`. Keys are pressed in the order written. */
export function parseCombo(combo: string): ParsedCombo {
  const parts = combo.split('+').map((p) => p.trim());
  if (parts.length === 0 || parts.some((p) => p === '')) {
    return { ok: false, error: 'Combo must look like Ctrl+Shift+T' };
  }
  if (parts.length > MAX_COMBO_KEYS) {
    return { ok: false, error: `At most ${MAX_COMBO_KEYS} keys` };
  }
  const codes: number[] = [];
  for (const p of parts) {
    const code = keyCode(p);
    if (code === undefined) return { ok: false, error: `Unknown key "${p.slice(0, 20)}"` };
    if (codes.includes(code)) return { ok: false, error: `Key "${p}" repeated` };
    codes.push(code);
  }
  return { ok: true, codes };
}

/** `[29, 42, 20]` → `['29:1','42:1','20:1','20:0','42:0','29:0']`: press in order, release in reverse. */
export function comboArgs(codes: readonly number[]): string[] {
  return [...codes.map((c) => `${c}:1`), ...[...codes].reverse().map((c) => `${c}:0`)];
}
