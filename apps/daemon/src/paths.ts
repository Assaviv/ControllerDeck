import { chmod, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `$XDG_CONFIG_HOME/controllerdeck` (default `~/.config/controllerdeck`). */
export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(base, 'controllerdeck');
}

/** Creates the config dir with mode 0700 (and tightens it if it already existed). */
export async function ensureConfigDir(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  return dir;
}

/** The built PWA. Resolves the same from `src/` (tsx) and `dist/` (node). */
export const defaultDeckDir = fileURLToPath(new URL('../../deck/dist', import.meta.url));
