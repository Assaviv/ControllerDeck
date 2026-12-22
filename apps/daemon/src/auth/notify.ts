import { need, type Platform } from '../platform/platform.js';

/** Shows the code that lets a phone answer Claude (09/05), and what it allows. */
export async function notifyAnswersCode(
  platform: Platform,
  code: string,
  deviceName: string,
): Promise<void> {
  // The phone chose its name, and the notification reads markup.
  const name = deviceName.replace(/[^\p{L}\p{N} ._()-]/gu, ' ').trim();
  await need(platform.session).showCode(
    'Let a phone answer Claude?',
    `Code: ${code} (valid for 2 minutes)\nIt could then let Claude run commands on this PC. Only type the code if you turned this on yourself.\nPhone: ${name}`,
  );
}

/** Shows the pairing code as a notification that stays. */
export async function notifyPairingCode(platform: Platform, code: string): Promise<void> {
  await need(platform.session).showCode(
    'ControllerDeck pairing',
    `Code: ${code} (valid for 2 minutes)`,
  );
}
