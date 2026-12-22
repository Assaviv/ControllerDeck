import * as sound from './sound';

/** Connectors with their own sound on success; the others only have the press sound. */
const ON_SUCCESS: Partial<Record<string, () => void>> = {
  'system.screenshot': sound.shutter,
};

/** The sound for the result of running `connector`, if it has one. */
export const soundFor = (connector: string, ok: boolean): (() => void) | undefined =>
  ok ? ON_SUCCESS[connector] : sound.error;
