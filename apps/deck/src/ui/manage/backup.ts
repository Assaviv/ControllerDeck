import { Config } from '@controllerdeck/protocol';
import { invalidTiles, type Lookup } from '../../builder/validate';

// Export / import of config.json (03/07). The PC validates every put again; these checks
// only give a readable reason before anything is sent.

export interface Counts {
  profiles: number;
  pages: number;
  tiles: number;
}

export function configCounts(c: Config): Counts {
  const pages = c.profiles.flatMap((p) => p.pages);
  return {
    profiles: c.profiles.length,
    pages: pages.length,
    tiles: pages.reduce((n, p) => n + p.tiles.length, 0),
  };
}

export type ImportResult = { ok: true; config: Config } | { ok: false; error: string };

/**
 * A file's text → a config, or why not: not JSON, not a config (the protocol schema), or a
 * tile whose action settings don't fit its connector (only when the catalog is known).
 */
export function parseImport(text: string, lookup: Lookup | null): ImportResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This is not a JSON file.' };
  }
  const parsed = Config.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.join('.') || 'the file';
    return {
      ok: false,
      error: `Not a valid ControllerDeck config: ${where}: ${issue?.message ?? 'invalid'}`,
    };
  }
  if (lookup) {
    const first = invalidTiles(parsed.data, lookup).entries().next().value;
    if (first) {
      const [id, problem] = first;
      const tile = parsed.data.profiles
        .flatMap((p) => p.pages)
        .flatMap((p) => p.tiles)
        .find((t) => t.id === id);
      const name = tile?.label ? `“${tile.label}”` : `Tile ${id}`;
      return { ok: false, error: `${name} has invalid settings: ${problem}` };
    }
  }
  return { ok: true, config: parsed.data };
}

/** Saves the config as `config.json` through the browser's download. */
export function downloadConfig(config: Config): void {
  const blob = new Blob([JSON.stringify(config, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'config.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
