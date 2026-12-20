// Key names for the key-combo widget. A subset of the daemon's keymap
// (apps/daemon/src/connectors/keys/keymap.ts, case-insensitive there), written the way the
// combo is shown and saved: `Ctrl+Shift+T`.

export const MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Super'] as const;
export type Modifier = (typeof MODIFIERS)[number];

const range = (from: string, to: string) =>
  Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_, i) =>
    String.fromCharCode(from.charCodeAt(0) + i),
  );

/** Grouped for the key selector. Values are saved as-is. */
export const KEY_GROUPS: { label: string; keys: { value: string; label?: string }[] }[] = [
  { label: 'Letters', keys: range('A', 'Z').map((value) => ({ value })) },
  { label: 'Numbers', keys: range('0', '9').map((value) => ({ value })) },
  {
    label: 'Arrows and navigation',
    keys: [
      { value: 'Left', label: '← Left' },
      { value: 'Right', label: '→ Right' },
      { value: 'Up', label: '↑ Up' },
      { value: 'Down', label: '↓ Down' },
      { value: 'Home' },
      { value: 'End' },
      { value: 'PageUp', label: 'Page Up' },
      { value: 'PageDown', label: 'Page Down' },
    ],
  },
  {
    label: 'Editing',
    keys: [
      { value: 'Enter' },
      { value: 'Tab' },
      { value: 'Esc', label: 'Esc (Escape)' },
      { value: 'Space' },
      { value: 'Backspace' },
      { value: 'Delete' },
      { value: 'Insert' },
      { value: 'Print', label: 'Print Screen' },
      { value: 'Menu' },
    ],
  },
  {
    label: 'Function keys',
    keys: Array.from({ length: 12 }, (_, i) => ({ value: `F${i + 1}` })),
  },
  {
    label: 'Symbols',
    keys: [
      { value: 'Minus', label: '- Minus' },
      { value: 'Equal', label: '= Equal' },
      { value: 'LeftBracket', label: '[ Left bracket' },
      { value: 'RightBracket', label: '] Right bracket' },
      { value: 'Semicolon', label: '; Semicolon' },
      { value: 'Apostrophe', label: "' Apostrophe" },
      { value: 'Grave', label: '` Backtick' },
      { value: 'Backslash', label: '\\ Backslash' },
      { value: 'Comma', label: ', Comma' },
      { value: 'Period', label: '. Period' },
      { value: 'Slash', label: '/ Slash' },
    ],
  },
  {
    label: 'Media',
    keys: [
      { value: 'PlayPause', label: 'Play/Pause' },
      { value: 'NextTrack', label: 'Next track' },
      { value: 'PrevTrack', label: 'Previous track' },
      { value: 'VolumeUp', label: 'Volume up' },
      { value: 'VolumeDown', label: 'Volume down' },
      { value: 'Mute' },
    ],
  },
];

const KNOWN = new Map<string, string>();
for (const g of KEY_GROUPS) for (const k of g.keys) KNOWN.set(k.value.toLowerCase(), k.value);
// Other spellings the daemon accepts.
// prettier-ignore
for (const [alias, canonical] of [
  ['control', 'Ctrl'], ['ctrl', 'Ctrl'], ['alt', 'Alt'], ['shift', 'Shift'], ['super', 'Super'],
  ['meta', 'Super'], ['win', 'Super'], ['cmd', 'Super'], ['escape', 'Esc'], ['return', 'Enter'],
  ['del', 'Delete'], ['ins', 'Insert'], ['pgup', 'PageUp'], ['pgdn', 'PageDown'],
  ['printscreen', 'Print'], ['equals', 'Equal'], ['quote', 'Apostrophe'], ['backtick', 'Grave'],
  ['dot', 'Period'], ['-', 'Minus'], ['=', 'Equal'], ['[', 'LeftBracket'], [']', 'RightBracket'],
  [';', 'Semicolon'], ["'", 'Apostrophe'], ['`', 'Grave'], ['\\', 'Backslash'], [',', 'Comma'],
  ['.', 'Period'], ['/', 'Slash'],
] as const) KNOWN.set(alias, canonical);

/** The canonical name of a key (`ctrl` → `Ctrl`, `t` → `T`), or undefined if unknown. */
export const canonicalKey = (name: string) => KNOWN.get(name.trim().toLowerCase());

export interface Combo {
  mods: Modifier[];
  key: string;
}

/** `Ctrl+Shift+T` → `{mods: ['Ctrl','Shift'], key: 'T'}`. Unknown parts are kept as the key. */
export function parseCombo(value: string): Combo {
  const mods: Modifier[] = [];
  let key = '';
  for (const raw of value.split('+')) {
    if (!raw.trim()) continue;
    const c = canonicalKey(raw) ?? raw.trim();
    if ((MODIFIERS as readonly string[]).includes(c)) {
      if (!mods.includes(c as Modifier)) mods.push(c as Modifier);
    } else key = c;
  }
  return { mods, key };
}

/** Modifiers in a fixed order, then the key: always `Ctrl+Alt+Shift+Super+Key`. */
export function formatCombo(c: Combo): string {
  return [...MODIFIERS.filter((m) => c.mods.includes(m)), ...(c.key ? [c.key] : [])].join('+');
}

/** Why a combo would be refused by the daemon, or undefined when it looks fine. */
export function comboError(value: string): string | undefined {
  if (!value.trim()) return 'Pick at least one key';
  const parts = value.split('+').map((p) => p.trim());
  if (parts.some((p) => !p)) return 'Pick at least one key';
  if (parts.length > 6) return 'At most 6 keys';
  const bad = parts.find((p) => !canonicalKey(p));
  return bad ? `Unknown key "${bad.slice(0, 20)}"` : undefined;
}

// KeyboardEvent.code → key name, for "Record" on a PC keyboard.
// prettier-ignore
const CODES: Record<string, string> = {
  ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Home: 'Home',
  End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Enter: 'Enter', NumpadEnter: 'Enter',
  Tab: 'Tab', Escape: 'Esc', Space: 'Space', Backspace: 'Backspace', Delete: 'Delete',
  Insert: 'Insert', PrintScreen: 'Print', ContextMenu: 'Menu', Minus: 'Minus', Equal: 'Equal',
  BracketLeft: 'LeftBracket', BracketRight: 'RightBracket', Semicolon: 'Semicolon',
  Quote: 'Apostrophe', Backquote: 'Grave', Backslash: 'Backslash', Comma: 'Comma',
  Period: 'Period', Slash: 'Slash', MediaPlayPause: 'PlayPause', MediaTrackNext: 'NextTrack',
  MediaTrackPrevious: 'PrevTrack', AudioVolumeUp: 'VolumeUp', AudioVolumeDown: 'VolumeDown',
  AudioVolumeMute: 'Mute',
};

const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/;

/** Key name for a keydown's `code`; undefined for modifiers and unmapped keys. */
export function keyFromCode(code: string): string | undefined {
  if (MODIFIER_CODES.test(code)) return undefined;
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1];
  m = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  if (m) return m[1];
  m = /^F([1-9]|1[0-2])$/.exec(code);
  if (m) return code;
  return CODES[code];
}

/** The modifiers held during a keyboard event. */
export function modsOf(e: {
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}): Modifier[] {
  return [
    ...(e.ctrlKey ? (['Ctrl'] as const) : []),
    ...(e.altKey ? (['Alt'] as const) : []),
    ...(e.shiftKey ? (['Shift'] as const) : []),
    ...(e.metaKey ? (['Super'] as const) : []),
  ];
}
