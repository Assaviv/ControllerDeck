import { readdirSync, readFileSync, watch, type FSWatcher } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, sep } from 'node:path';

/**
 * Installed applications from `.desktop` files (freedesktop Desktop Entry spec).
 *
 * Shared helper: `apps.launch` uses it for its picker and validation, and the window
 * connectors (04/03) reuse it to map windows to apps (`startupWMClass`) and for their
 * app pickers. Use the process-wide `desktopEntries()` index; build your own
 * `DesktopEntryIndex` only in tests.
 */

/** The fields of a `[Desktop Entry]` group we care about. */
export interface ParsedDesktopEntry {
  type?: string;
  name?: string;
  icon?: string;
  /** Informational only. Never run it: launch through `gtk-launch <id>`. */
  exec?: string;
  noDisplay: boolean;
  /** `Hidden=true` means "deleted": it masks entries of the same id in later dirs. */
  hidden: boolean;
  onlyShowIn: string[];
  notShowIn: string[];
  startupWMClass?: string;
  mimeTypes: string[];
}

export interface DesktopEntry {
  /** Desktop file id, e.g. `org.mozilla.firefox.desktop` (subdirs joined with `-`). */
  id: string;
  name: string;
  icon?: string;
  exec?: string;
  startupWMClass?: string;
  /** Declares it opens https links (`x-scheme-handler/https`): a web browser. */
  browser: boolean;
  /** False for `NoDisplay`, or excluded from GNOME by `OnlyShowIn`/`NotShowIn`. */
  visible: boolean;
  /** Absolute path of the file that won (earlier dirs take precedence). */
  path: string;
}

const DESKTOP = 'GNOME';

function unescape(value: string): string {
  return value.replace(/\\(.)/g, (_, c: string) =>
    c === 's' ? ' ' : c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c,
  );
}

const list = (v: string | undefined) => (v ? v.split(';').filter(Boolean) : []);

/** Parses the `[Desktop Entry]` group. Localized keys (`Name[de]`) are ignored. */
export function parseDesktopEntry(text: string): ParsedDesktopEntry {
  const kv = new Map<string, string>();
  let inMain = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) {
      inMain = line === '[Desktop Entry]';
      continue;
    }
    if (!inMain) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (key.includes('[') || kv.has(key)) continue;
    kv.set(key, unescape(line.slice(eq + 1).trim()));
  }
  return {
    type: kv.get('Type'),
    name: kv.get('Name'),
    icon: kv.get('Icon') || undefined,
    exec: kv.get('Exec') || undefined,
    noDisplay: kv.get('NoDisplay') === 'true',
    hidden: kv.get('Hidden') === 'true',
    onlyShowIn: list(kv.get('OnlyShowIn')),
    notShowIn: list(kv.get('NotShowIn')),
    startupWMClass: kv.get('StartupWMClass') || undefined,
    mimeTypes: list(kv.get('MimeType')),
  };
}

/**
 * Application dirs in precedence order: user, user flatpak, system flatpak, local, system.
 * Honors `XDG_DATA_HOME`; deliberately not `XDG_DATA_DIRS`, which a systemd unit may lack.
 */
export function defaultApplicationDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const dataHome = env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
  return [
    join(dataHome, 'applications'),
    join(dataHome, 'flatpak', 'exports', 'share', 'applications'),
    '/var/lib/flatpak/exports/share/applications',
    '/usr/local/share/applications',
    '/usr/share/applications',
  ];
}

function scanDir(dir: string): string[] {
  try {
    return readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) =>
      f.endsWith('.desktop'),
    );
  } catch {
    return []; // missing dir
  }
}

/** Builds the id → entry map. Earlier dirs win; `Hidden` and non-apps mask later ones. */
export function scanApplications(dirs: readonly string[]): Map<string, DesktopEntry> {
  const seen = new Set<string>();
  const out = new Map<string, DesktopEntry>();
  for (const dir of dirs) {
    for (const rel of scanDir(dir)) {
      const id = relative(dir, join(dir, rel)).split(sep).join('-');
      if (seen.has(id)) continue;
      seen.add(id);
      const path = join(dir, rel);
      let parsed: ParsedDesktopEntry;
      try {
        parsed = parseDesktopEntry(readFileSync(path, 'utf8'));
      } catch {
        continue;
      }
      if (parsed.hidden || parsed.type !== 'Application' || !parsed.name) continue;
      const shown =
        !parsed.noDisplay &&
        (parsed.onlyShowIn.length === 0 || parsed.onlyShowIn.includes(DESKTOP)) &&
        !parsed.notShowIn.includes(DESKTOP);
      out.set(id, {
        id,
        name: parsed.name,
        icon: parsed.icon,
        exec: parsed.exec,
        startupWMClass: parsed.startupWMClass,
        browser: parsed.mimeTypes.includes('x-scheme-handler/https'),
        visible: shown,
        path,
      });
    }
  }
  return out;
}

export interface DesktopEntryIndexOptions {
  dirs?: readonly string[];
  /** Watch the dirs and rescan on change (default true). */
  watch?: boolean;
  /** Rescan at most this often even without a watch event (default 60s). */
  maxAgeMs?: number;
}

/**
 * Cached index of installed apps. Synchronous on purpose so zod params can validate an
 * id: the first call scans (a few ms), later calls hit the cache until a watcher event
 * or `maxAgeMs` marks it stale. Watchers are `unref`ed and never keep the daemon alive.
 */
export class DesktopEntryIndex {
  private readonly dirs: readonly string[];
  private readonly watchEnabled: boolean;
  private readonly maxAgeMs: number;
  private cache: Map<string, DesktopEntry> | undefined;
  private scannedAt = 0;
  private watchers: FSWatcher[] = [];

  constructor(opts: DesktopEntryIndexOptions = {}) {
    this.dirs = opts.dirs ?? defaultApplicationDirs();
    this.watchEnabled = opts.watch ?? true;
    this.maxAgeMs = opts.maxAgeMs ?? 60_000;
  }

  private load(): Map<string, DesktopEntry> {
    if (!this.cache || Date.now() - this.scannedAt > this.maxAgeMs) {
      if (this.watchEnabled && this.watchers.length === 0) this.startWatching();
      this.cache = scanApplications(this.dirs);
      this.scannedAt = Date.now();
    }
    return this.cache;
  }

  private startWatching(): void {
    for (const dir of this.dirs) {
      try {
        const w = watch(dir, { persistent: false }, () => this.invalidate());
        w.on('error', () => this.invalidate());
        w.unref();
        this.watchers.push(w);
      } catch {
        // dir doesn't exist; maxAgeMs picks it up if it appears
      }
    }
  }

  /** Forces a rescan on the next access. */
  invalidate(): void {
    this.cache = undefined;
  }

  /** Launchable app by id (visible or not), or undefined. */
  get(id: string): DesktopEntry | undefined {
    return this.load().get(id);
  }

  has(id: string): boolean {
    return this.load().has(id);
  }

  /** Apps sorted by name. Only those shown in GNOME's app grid unless `includeHidden`. */
  list(opts: { includeHidden?: boolean } = {}): DesktopEntry[] {
    return [...this.load().values()]
      .filter((e) => opts.includeHidden || e.visible)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  /** Stops the watchers. */
  close(): void {
    for (const w of this.watchers) w.close();
    this.watchers = [];
  }
}

let shared: DesktopEntryIndex | undefined;

/** The process-wide index over the default dirs. */
export function desktopEntries(): DesktopEntryIndex {
  return (shared ??= new DesktopEntryIndex());
}

/** Desktop ids are file names; this also rules out a leading `-` reaching argv. */
export const DESKTOP_ID = /^[A-Za-z0-9_][A-Za-z0-9._+-]*\.desktop$/;
