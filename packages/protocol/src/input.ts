import { z } from 'zod';

// High-rate PC input from the trackpad and keyboard tiles (05/05). Client → server only,
// authenticated sockets only. The deck sends motion at most once per animation frame; the
// daemon adds up whatever arrives, clamps it and applies it every few ms (no queue, so a
// stall never turns into a burst).

/** One axis of motion. zod 4 numbers are finite: NaN and ±Infinity are rejected. The daemon
 * clamps (pointer ±200 px, scroll ±10 notches); this bound only rejects nonsense. */
const delta = z.number().min(-10_000).max(10_000);

/** Move the pointer by (dx, dy) pixels (relative; positive = right / down). */
export const InputPointer = z.strictObject({
  type: z.literal('input.pointer'),
  dx: delta,
  dy: delta,
});

export const MOUSE_BUTTONS = ['left', 'right', 'middle'] as const;
export type MouseButton = (typeof MOUSE_BUTTONS)[number];

/** Press, release or click a mouse button. `down` without `up` is a drag (drag lock). */
export const InputButton = z.strictObject({
  type: z.literal('input.button'),
  button: z.enum(MOUSE_BUTTONS),
  state: z.enum(['down', 'up', 'click']),
});

/** Scroll by wheel notches (fractions add up on the PC). Positive dy = down, dx = right. */
export const InputScroll = z.strictObject({
  type: z.literal('input.scroll'),
  dx: delta,
  dy: delta,
});

export const MAX_INPUT_TEXT = 500;

/** Type text into the focused window (same path as `keys.type`, US layout). */
export const InputText = z.strictObject({
  type: z.literal('input.text'),
  text: z.string().min(1).max(MAX_INPUT_TEXT),
});

export type InputPointer = z.infer<typeof InputPointer>;
export type InputButton = z.infer<typeof InputButton>;
export type InputScroll = z.infer<typeof InputScroll>;
export type InputText = z.infer<typeof InputText>;
export type InputMessage = InputPointer | InputButton | InputScroll | InputText;

export const INPUT_TYPES = ['input.pointer', 'input.button', 'input.scroll', 'input.text'] as const;

export const isInputMessage = (msg: { type: string }): msg is InputMessage =>
  (INPUT_TYPES as readonly string[]).includes(msg.type);

// ---------- Tile props ----------

export const TrackpadProps = z.strictObject({
  /** Pointer speed multiplier. */
  sensitivity: z.number().min(0.25).max(4).default(1),
  /** How much faster quick flicks go (0 = linear). */
  acceleration: z.number().min(0).max(2).default(1),
  /** Content follows the fingers, like scrolling on the phone. */
  naturalScroll: z.boolean().default(true),
});
export type TrackpadProps = z.infer<typeof TrackpadProps>;

export const KeyboardProps = z.strictObject({
  /** Show the quick keys row (Esc, Tab, arrows, Ctrl+C, Backspace, Enter). */
  quickKeys: z.boolean().default(true),
  /** Press Enter on the PC after typing the text. */
  sendEnter: z.boolean().default(false),
});
export type KeyboardProps = z.infer<typeof KeyboardProps>;
