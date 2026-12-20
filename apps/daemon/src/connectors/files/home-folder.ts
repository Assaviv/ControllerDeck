import { readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { z } from 'zod';

export type HomeFolderResult = { ok: true; path: string } | { ok: false; error: string };

/**
 * Resolves a folder that must exist and live under `$HOME`, after following symlinks.
 * Accepts an absolute path or `~` / `~/…`. Returns the real path (what callers should use).
 */
export function resolveHomeFolder(input: string, home: string = homedir()): HomeFolderResult {
  let p = input;
  if (p === '~') p = home;
  else if (p.startsWith('~/')) p = join(home, p.slice(2));
  if (!isAbsolute(p)) return { ok: false, error: 'Path must be absolute' };
  if (p.includes('\0')) return { ok: false, error: 'Invalid path' };
  let real: string;
  let realHome: string;
  try {
    realHome = realpathSync(home);
  } catch {
    return { ok: false, error: 'Home folder not found' };
  }
  try {
    real = realpathSync(p);
  } catch {
    return { ok: false, error: 'Folder does not exist' };
  }
  if (real !== realHome && !real.startsWith(realHome + sep)) {
    return { ok: false, error: 'Folder must be inside your home folder' };
  }
  try {
    if (!statSync(real).isDirectory()) return { ok: false, error: 'Not a folder' };
  } catch {
    return { ok: false, error: 'Folder does not exist' };
  }
  return { ok: true, path: real };
}

/**
 * A params field for a folder under `$HOME`. Parsing outputs the resolved real path,
 * so `run` never sees `~` or a symlink. `$HOME` is read at parse time.
 */
export function homeFolder(label: string) {
  return z
    .string()
    .min(1)
    .max(4096)
    .transform((value, c) => {
      const r = resolveHomeFolder(value);
      if (!r.ok) {
        c.addIssue({ code: 'custom', message: r.error });
        return z.NEVER;
      }
      return r.path;
    })
    .describe(label)
    .meta({ widget: 'folder' });
}

export const MAX_FOLDER_ITEMS = 500;

export type SubfolderResult =
  { ok: true; items: { value: string; label: string }[] } | { ok: false; error: string };

/**
 * The folder browser behind `catalog.options{path}`: the visible sub-folders of `input`
 * (checked like `resolveHomeFolder`: real path, inside `$HOME`, a directory). Values are
 * `~/…` paths, so the deck never needs to know the home path. Hidden folders (`.name`) and
 * symlinks that lead outside `$HOME` are left out. Sorted by name, at most 500.
 */
export function listHomeSubfolders(input: string, home: string = homedir()): SubfolderResult {
  const r = resolveHomeFolder(input, home);
  if (!r.ok) return r;
  const realHome = realpathSync(home);
  const rel = relative(realHome, r.path);
  const base = rel ? `~/${rel.split(sep).join('/')}` : '~';
  let names: string[];
  try {
    names = readdirSync(r.path, { withFileTypes: true })
      .filter((d) => !d.name.startsWith('.'))
      .filter(
        (d) =>
          d.isDirectory() ||
          (d.isSymbolicLink() && resolveHomeFolder(join(r.path, d.name), home).ok),
      )
      .map((d) => d.name);
  } catch {
    return { ok: false, error: 'Folder cannot be read' };
  }
  names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return {
    ok: true,
    items: names
      .slice(0, MAX_FOLDER_ITEMS)
      .map((name) => ({ value: `${base}/${name}`, label: name })),
  };
}
