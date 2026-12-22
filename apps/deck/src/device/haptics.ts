let enabled = true;

export function setVibrationEnabled(on: boolean): void {
  enabled = on;
}

function vibrate(pattern: number | number[]): void {
  if (enabled && 'vibrate' in navigator) navigator.vibrate(pattern);
}

/** Short tick, fired the moment a tile is pressed. */
export const tap = () => vibrate(15);
/** Very light tick each 10% a slider moves through (05/04). */
export const detent = () => vibrate(6);
/** Distinct pattern when the PC reports a failure. */
export const error = () => vibrate([40, 60, 40]);
/** Claude Code is waiting for an answer (05/03). */
export const needsInput = () => vibrate([80, 80, 80]);
/** Claude Code finished its turn (05/03). */
export const done = () => vibrate(200);
