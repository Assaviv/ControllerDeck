/**
 * The friendly key names a combo is written with (`Ctrl+Shift+T`), the same on every PC. US
 * layout only. Each platform turns the main name into its own key code.
 */

// prettier-ignore
const ALIASES: Record<string, string> = {
  // Modifiers (left-hand by default).
  ctrl: 'leftctrl', control: 'leftctrl',
  shift: 'leftshift',
  alt: 'leftalt', altgr: 'rightalt',
  super: 'leftsuper', meta: 'leftsuper', win: 'leftsuper', cmd: 'leftsuper',
  escape: 'esc', return: 'enter',
  print: 'printscreen', sysrq: 'printscreen',
  ins: 'insert', del: 'delete',
  pgup: 'pageup', pgdn: 'pagedown',
  equals: 'equal', quote: 'apostrophe', backtick: 'grave', dot: 'period',
  // Single characters (except `+`, the separator).
  '-': 'minus', '=': 'equal', '[': 'leftbracket', ']': 'rightbracket', ';': 'semicolon',
  "'": 'apostrophe', '`': 'grave', '\\': 'backslash', ',': 'comma', '.': 'period', '/': 'slash',
};

/** Every main key name. */
export const KEY_NAMES: ReadonlySet<string> = new Set([
  ...'abcdefghijklmnopqrstuvwxyz0123456789',
  ...Array.from({ length: 24 }, (_, i) => `f${i + 1}`),
  ...['leftctrl', 'rightctrl', 'leftshift', 'rightshift', 'leftalt', 'rightalt'],
  ...['leftsuper', 'rightsuper'],
  ...['esc', 'backspace', 'tab', 'enter', 'space', 'capslock', 'menu', 'printscreen'],
  ...['scrolllock', 'pause', 'insert', 'delete', 'home', 'end', 'pageup', 'pagedown'],
  ...['up', 'down', 'left', 'right'],
  ...['minus', 'equal', 'leftbracket', 'rightbracket', 'semicolon', 'apostrophe', 'grave'],
  ...['backslash', 'comma', 'period', 'slash'],
  ...['mute', 'volumedown', 'volumeup', 'playpause', 'nexttrack', 'prevtrack', 'stop'],
]);

export const MAX_COMBO_KEYS = 6;

export type ParsedKeys = { ok: true; keys: string[] } | { ok: false; error: string };

/** `Ctrl+Shift+T` → `['leftctrl', 'leftshift', 't']`, in the order written. */
export function parseKeys(combo: string): ParsedKeys {
  const parts = combo.split('+').map((p) => p.trim());
  if (parts.length === 0 || parts.some((p) => p === '')) {
    return { ok: false, error: 'Combo must look like Ctrl+Shift+T' };
  }
  if (parts.length > MAX_COMBO_KEYS) {
    return { ok: false, error: `At most ${MAX_COMBO_KEYS} keys` };
  }
  const keys: string[] = [];
  for (const p of parts) {
    const written = p.toLowerCase();
    const key = Object.hasOwn(ALIASES, written) ? ALIASES[written]! : written;
    if (!KEY_NAMES.has(key)) return { ok: false, error: `Unknown key "${p.slice(0, 20)}"` };
    if (keys.includes(key)) return { ok: false, error: `Key "${p}" repeated` };
    keys.push(key);
  }
  return { ok: true, keys };
}
