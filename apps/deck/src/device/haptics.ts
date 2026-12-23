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
/** Claude Code stopped on an error (09/04). */
export const claudeError = () => vibrate([80, 80, 200]);
/** A Claude plan limit reached 80% (09/04). */
export const limitHigh = () => vibrate([80, 60, 80]);
/** A Claude plan limit reached 95% (09/04). */
export const limitFull = () => vibrate([200, 80, 200]);
/** A full Claude plan limit has reset (09/04). */
export const limitReset = () => vibrate(60);
/** A Claude subagent finished: the softest of them (09/04). */
export const subagentDone = () => vibrate(30);
