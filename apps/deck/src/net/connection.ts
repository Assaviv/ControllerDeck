import { createStore, useStore } from 'zustand';
import type { ConnectionMode } from '../device/settings';
import type { ConnState } from './socket';
import type { TransportKind } from './transport';

// Which connection the deck uses, cable or Bluetooth, and what the screens may show about it
// (06/03). The socket does the connecting; it is the only one that writes this store.

export interface ConnectionInfo {
  /** This phone's setting. */
  mode: ConnectionMode;
  /** The connection in use; null while there is none. */
  active: TransportKind | null;
  /** The user has chosen a PC in Chrome's Bluetooth list. Not looked up when set to `usb`. */
  granted: boolean;
  /** The PC refused this copy of the app over Bluetooth: it is too old. */
  outdated: boolean;
}

export const connectionStore = createStore<ConnectionInfo>()(() => ({
  mode: 'auto',
  active: null,
  granted: false,
  outdated: false,
}));

export const useConnection = <T>(sel: (s: ConnectionInfo) => T): T =>
  useStore(connectionStore, sel);

/** What to try, in this order. */
export function kindsFor({ mode, granted }: ConnectionInfo): TransportKind[] {
  if (mode === 'auto') return granted ? ['usb', 'bluetooth'] : ['usb'];
  return [mode];
}

/**
 * Whether the daemon answers over the cable. HEAD, because the service worker answers GET from
 * its cache; not a WebSocket, because Chrome delays new ones by seconds after repeated failures.
 */
export const cableAnswers = (): Promise<boolean> =>
  fetch('/', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(3000) }).then(
    (r) => r.ok,
    () => false,
  );

/** Fetches a newer app if the cable is in; the page reloads itself then (`registerSW`). */
export async function updateApp(): Promise<void> {
  try {
    await (await navigator.serviceWorker?.getRegistration())?.update();
  } catch {
    // no cable
  }
}

/** This phone uses Bluetooth, or was told not to. Until then the screens don't mention it. */
const choiceMade = (s: ConnectionInfo) => s.granted || s.mode !== 'auto';

/** The connection to show an icon for; null while there is none, or there is only the cable. */
export const useShownKind = () => useConnection((s) => (choiceMade(s) ? s.active : null));

/** The connection state in words. */
export const useConnLabel = (state: ConnState): string => useConnection((s) => connLabel(state, s));

function connLabel(state: ConnState, s: ConnectionInfo): string {
  if (state === 'open') {
    if (!choiceMade(s)) return 'Connected';
    return s.active === 'bluetooth' ? 'Connected by Bluetooth' : 'Connected by cable';
  }
  if (state === 'connecting') return 'Connecting…';
  if (s.outdated) return 'Plug in the cable once to update the app';
  if (s.mode === 'bluetooth') return 'Bluetooth not connected';
  if (s.mode === 'auto' && s.granted) return 'Plug in the cable, or connect by Bluetooth';
  return 'Plug in the cable';
}
