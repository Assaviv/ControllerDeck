// How far the Bluetooth setup guide got on this phone (06/04). It has to survive the app being
// closed: one of its steps is force-stopping Chrome.

export const SETUP_STEPS = ['allow', 'pair', 'sound', 'restart', 'choose', 'test'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

interface Progress {
  step: SetupStep;
  /** Closed with ✕ = false: it doesn't open by itself, but continues here. */
  open: boolean;
}

const KEY = 'controllerdeck.bluetoothSetup';

export function loadSetup(): Progress | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Progress | null;
    return p && SETUP_STEPS.includes(p.step) ? { step: p.step, open: p.open === true } : null;
  } catch {
    return null;
  }
}

export const saveSetup = (p: Progress) => localStorage.setItem(KEY, JSON.stringify(p));
export const clearSetup = () => localStorage.removeItem(KEY);

/** Starts the guide, or continues where it was closed. */
export const openSetup = () => saveSetup({ step: loadSetup()?.step ?? 'allow', open: true });

/** The app starts: whether to show the guide. The restart it was waiting for has happened. */
export function resumeSetup(): boolean {
  const p = loadSetup();
  if (p?.step === 'restart') saveSetup({ ...p, step: 'choose' });
  return p?.open ?? false;
}
