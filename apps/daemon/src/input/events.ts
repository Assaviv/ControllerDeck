import type { MouseButton } from '@controllerdeck/protocol';

// Linux input events, as ydotoold wants them (05/05). Verified against the installed
// ydotool 1.0.4 binaries (objdump): the client opens socket(AF_UNIX, SOCK_DGRAM, 0), connects
// to the daemon's socket and write()s one 24-byte `struct input_event` per datagram, time
// zeroed; ydotoold recv()s exactly 24 bytes and writes them unchanged to its uinput device.
// Its device enables REL_X, REL_Y, REL_Z, REL_WHEEL and REL_HWHEEL (no hi-res wheel).
// Layout on 64-bit Linux (x86_64, aarch64; little-endian), see <linux/input.h>:
//   0..15  struct timeval (zero)   16..17 type (u16)   18..19 code (u16)   20..23 value (s32)

export const EV_SYN = 0x00;
export const EV_KEY = 0x01;
export const EV_REL = 0x02;
export const SYN_REPORT = 0;
export const REL_X = 0x00;
export const REL_Y = 0x01;
export const REL_HWHEEL = 0x06;
export const REL_WHEEL = 0x08;

export const BUTTON_CODES: Record<MouseButton, number> = {
  left: 0x110, // BTN_LEFT
  right: 0x111, // BTN_RIGHT
  middle: 0x112, // BTN_MIDDLE
};

export const EVENT_SIZE = 24;

export interface InputEvent {
  type: number;
  code: number;
  value: number;
}

const SYN: InputEvent = { type: EV_SYN, code: SYN_REPORT, value: 0 };

/** Packs events back to back, `EVENT_SIZE` bytes each (one datagram per event on the wire). */
export function encodeEvents(events: readonly InputEvent[]): Buffer {
  const buf = Buffer.alloc(events.length * EVENT_SIZE);
  events.forEach((e, i) => {
    const at = i * EVENT_SIZE;
    buf.writeUInt16LE(e.type, at + 16);
    buf.writeUInt16LE(e.code, at + 18);
    buf.writeInt32LE(e.value, at + 20);
  });
  return buf;
}

/** One relative move (integer pixels), then SYN. Empty when both are 0. */
export function moveEvents(dx: number, dy: number): InputEvent[] {
  const out: InputEvent[] = [];
  if (dx) out.push({ type: EV_REL, code: REL_X, value: dx });
  if (dy) out.push({ type: EV_REL, code: REL_Y, value: dy });
  if (out.length) out.push(SYN);
  return out;
}

/**
 * Whole wheel notches, then SYN. `dy` positive = scroll down, which is a negative REL_WHEEL
 * (the kernel's wheel counts "away from the user" as positive); `dx` positive = right.
 */
export function wheelEvents(dx: number, dy: number): InputEvent[] {
  const out: InputEvent[] = [];
  if (dx) out.push({ type: EV_REL, code: REL_HWHEEL, value: dx });
  if (dy) out.push({ type: EV_REL, code: REL_WHEEL, value: -dy });
  if (out.length) out.push(SYN);
  return out;
}

/** Press (`down` true) or release a mouse button, then SYN. */
export function buttonEvents(button: MouseButton, down: boolean): InputEvent[] {
  return [{ type: EV_KEY, code: BUTTON_CODES[button], value: down ? 1 : 0 }, SYN];
}
