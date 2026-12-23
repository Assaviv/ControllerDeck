import { run } from '../exec.js';

/** Shows the code that lets a phone answer Claude (09/05), and what it allows. */
export async function notifyAnswersCode(code: string, deviceName: string): Promise<void> {
  // The phone chose its name, and the notification reads markup.
  const name = deviceName.replace(/[^\p{L}\p{N} ._()-]/gu, ' ').trim();
  await run('notify-send', [
    '-u',
    'critical',
    '-a',
    'ControllerDeck',
    'Let a phone answer Claude?',
    `Code: ${code} (valid for 2 minutes)\nIt could then let Claude run commands on this PC. Only type the code if you turned this on yourself.\nPhone: ${name}`,
  ]);
}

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
