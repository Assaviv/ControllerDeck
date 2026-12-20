import { randomBytes } from 'node:crypto';
import { open, rename as fsRename, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

export interface AtomicFs {
  rename: (from: string, to: string) => Promise<void>;
}

/**
 * Writes `data` to a temp file next to `file` (mode 0600), fsyncs it, then renames it over
 * `file`. A crash at any point leaves either the old file or the new one, never a mix.
 */
export async function atomicWrite(
  file: string,
  data: string,
  fs: AtomicFs = { rename: fsRename },
): Promise<void> {
  const tmp = join(dirname(file), `.${basename(file)}.${randomBytes(6).toString('hex')}.tmp`);
  const handle = await open(tmp, 'wx', 0o600);
  try {
    await handle.writeFile(data, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await fs.rename(tmp, file);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}
