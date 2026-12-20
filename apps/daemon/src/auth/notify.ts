import { run } from '../exec.js';

/** Shows the pairing code as a critical GNOME notification. */
export async function notifyPairingCode(code: string): Promise<void> {
  await run('notify-send', [
    '-u',
    'critical',
    '-a',
    'ControllerDeck',
    'ControllerDeck pairing',
    `Code: ${code} (valid for 2 minutes)`,
  ]);
}
