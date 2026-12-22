import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

/**
 * Finds an executable the way a shell would: the first `dir/name` on `PATH` that is a
 * regular file with the execute bit. `extraDirs` are searched after PATH (used for
 * `~/.local/bin`, which a systemd user unit's PATH often lacks). Returns the absolute path.
 */
export function findOnPath(
  name: string,
  pathEnv: string | undefined = process.env.PATH,
  extraDirs: readonly string[] = [],
): string | undefined {
  if (!name || name.includes('/')) return undefined;
  const dirs = [...(pathEnv ?? '').split(delimiter), ...extraDirs];
  for (const dir of dirs) {
    if (!dir || !isAbsolute(dir)) continue; // never resolve relative to the daemon's cwd
    const full = join(dir, name);
    try {
      accessSync(full, constants.X_OK);
      if (statSync(full).isFile()) return full;
    } catch {
      // not here
    }
  }
  return undefined;
}

/** `~/.local/bin`: where the native `claude` installer and pipx put binaries. */
export const userBinDirs = (): string[] => [join(homedir(), '.local', 'bin')];
