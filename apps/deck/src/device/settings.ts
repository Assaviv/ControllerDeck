import { useCallback, useState } from 'react';

/** How this phone connects: the cable when it is in and Bluetooth otherwise, or only one. */
export type ConnectionMode = 'auto' | 'usb' | 'bluetooth';

export interface Settings {
  vibration: boolean;
  /** Loudness of the sound effects, 0–100; 0 = off. */
  effectsVolume: number;
  /** Loudness of the spoken announcements, 0–100; 0 = off. */
  voiceVolume: number;
  /** The `voiceURI` of the voice that speaks them; '' = the phone's default English voice. */
  voiceURI: string;
  /** Say a Claude session's title, not only its project (09/06). */
  sayTitles: boolean;
  keepAwake: boolean;
  /** Follow the PC's focus with context rules (per device: a second phone may not want it). */
  autoSwitch: boolean;
  /** Show the small popup with the window's details when focus changes on the PC. */
  focusPopup: boolean;
  connection: ConnectionMode;
  // Claude alerts (09/04): vibration, sound and voice of each kind, on or off.
  alertDone: boolean;
  alertNeedsInput: boolean;
  /** Also decides whether the PC is asked for the plan usage without a usage tile. */
  alertLimit: boolean;
  alertSubagent: boolean;
  alertError: boolean;
}

const KEY = 'controllerdeck.settings';
const DEFAULTS: Settings = {
  vibration: true,
  effectsVolume: 50,
  voiceVolume: 70,
  voiceURI: '',
  sayTitles: true,
  keepAwake: true,
  autoSwitch: true,
  focusPopup: true,
  connection: 'auto',
  alertDone: true,
  alertNeedsInput: true,
  alertLimit: true,
  alertSubagent: true,
  alertError: true,
};

export function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return DEFAULTS;
  }
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const [settings, setSettings] = useState(loadSettings);
  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  return [settings, update];
}
