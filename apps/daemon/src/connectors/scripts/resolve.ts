import { constants } from 'node:fs';
import { access, lstat, readdir, realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { configDir } from '../../paths.js';

/** `~/.config/controllerdeck/scripts` (honours `XDG_CONFIG_HOME`, read on every call). */
export const scriptsDir = (env: NodeJS.ProcessEnv = process.env) => join(configDir(env), 'scripts');

const NAME = /^[\w.-]+$/;

/**
 * Resolves a script name to the absolute path to run, or returns a short reason it is refused.
 * Rules: plain name (no `/`, no leading `.`), its real path is directly inside the real scripts
 * dir (so no `..` and no symlink pointing out), a regular file, owned by us, executable.
 */
export async function resolveScript(
  dir: string,
  name: string,
): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  if (!NAME.test(name) || name.startsWith('.') || name.length > 128) {
    return { ok: false, error: 'bad script name' };
  }
  const uid = process.getuid?.();
  try {
    const root = await realpath(dir);
    const rootStat = await stat(root);
    if (!rootStat.isDirectory() || rootStat.uid !== uid) {
      return { ok: false, error: 'scripts dir must be a directory owned by you' };
    }
    const real = await realpath(join(root, name));
    if (dirname(real) !== root) return { ok: false, error: 'script is outside the scripts dir' };
    // lstat the resolved path: it must be the file itself, not another link.
    const st = await lstat(real);
    if (!st.isFile()) return { ok: false, error: 'script is not a regular file' };
    if (st.uid !== uid) return { ok: false, error: 'script is not owned by you' };
    await access(real, constants.X_OK).catch(() => {
      throw new Error('not executable');
    });
    return { ok: true, path: real };
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === 'not executable') return { ok: false, error: 'script is not executable' };
    return { ok: false, error: 'script not found' };
  }
}

/** Names of the runnable scripts directly in `dir`, sorted. Missing dir → []. */
export async function listScripts(dir: string): Promise<string[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  const ok = await Promise.all(names.map(async (n) => (await resolveScript(dir, n)).ok));
  return names.filter((_, i) => ok[i]).sort();
}
