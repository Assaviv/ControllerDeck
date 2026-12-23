import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

/**
 * Writes to the terminal the daemon was started in, and says whether there is one.
 *
 * This is `/dev/tty` and not standard output on purpose: standard output is the log, and under
 * systemd it goes into the journal, where a code would stay and other programs could read it. A
 * service has no terminal, so nothing is written then. Nor has a daemon that Sway or Hyprland
 * started: its standard output may be the text console behind the desktop, which nobody sees.
 */
export async function printOnTerminal(text: string, tty = '/dev/tty'): Promise<boolean> {
  // eslint-disable-next-line no-control-regex
  const plain = text.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, ' ');
  try {
    // Not waiting: a terminal that is stopped with Ctrl+S would hold us up.
    const file = await open(tty, constants.O_WRONLY | constants.O_NOCTTY | constants.O_NONBLOCK);
    try {
      await file.write(`\n${plain}\n\n`);
    } finally {
      await file.close();
    }
    return true;
  } catch {
    return false;
  }
}
