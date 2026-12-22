import { readFileSync, statSync } from 'node:fs';

/**
 * ydotool 0.1.8 (Ubuntu 24.04, Debian 12) takes other arguments, and `ydotool --version` exists
 * in no version. Every 1.x reads `YDOTOOL_SOCKET`, which we set, and 0.1.8 doesn't know it: so
 * look for that name in the program itself. This starts nothing, and only a changed file is read
 * again. scripts/lib/packages.sh does the same.
 */
const MARKER = 'YDOTOOL_SOCKET';
const ELF = Buffer.from('\x7fELF', 'latin1');

let last: { key: string; tooOld: boolean } | undefined;

/** False when in doubt: a wrapper script, or a file that can't be read. */
export function ydotoolTooOld(path: string): boolean {
  try {
    const { mtimeMs, size } = statSync(path);
    const key = `${path} ${mtimeMs} ${size}`;
    if (last?.key !== key) {
      const file = readFileSync(path);
      last = { key, tooOld: file.subarray(0, 4).equals(ELF) && !file.includes(MARKER) };
    }
    return last.tooOld;
  } catch {
    return false;
  }
}
