import { EventEmitter } from 'node:events';
import { mkdir, readdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { watch, type FSWatcher } from 'chokidar';
import { Config, type Tile, type TileAction } from '@controllerdeck/protocol';
import type { ActionValidator } from './actions.js';
import { atomicWrite, type AtomicFs } from './atomic.js';
import { defaultConfig } from './defaults.js';

export const CONFIG_FILE = 'config.json';
export const HISTORY_DIR = 'history';
export const HISTORY_LIMIT = 20;

/** Minimal logger shape; Fastify's / pino's logger fits. */
export interface StoreLog {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export interface ConfigStoreOptions {
  /** The config dir (`configDir()` in production, a temp dir in tests). Must exist. */
  dir: string;
  validateAction: ActionValidator;
  log?: StoreLog;
  historyLimit?: number;
  /** Test hook for simulating a crash between temp write and rename. */
  fs?: AtomicFs;
  /** Debounce for external edits (ms). */
  watchStabilityMs?: number;
  /** The config written when there is none (default: the starter profile). */
  defaults?: () => Config;
}

export type PutResult =
  | { ok: true; config: Config }
  | { ok: false; code: 'invalid'; error: string }
  | { ok: false; code: 'conflict'; current: Config };

type Check = { ok: true; config: Config } | { ok: false; error: string };

const silent: StoreLog = { info() {}, warn() {}, error() {} };

/**
 * The config file on the PC. Every write is validated (schema + each tile action), checked
 * against the expected rev, written atomically with mode 0600, and the previous version is
 * kept in `history/<rev>.json`.
 *
 * Events: `change(config, source: 'put' | 'external')` — 03/02 broadcasts on it.
 */
export class ConfigStore extends EventEmitter {
  readonly file: string;
  readonly historyDir: string;
  private current: Config | undefined;
  /** Exact text of our last write, so the watcher can skip our own changes. */
  private lastWritten: string | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private watcher: FSWatcher | undefined;
  private readonly log: StoreLog;
  private readonly historyLimit: number;

  constructor(private readonly opts: ConfigStoreOptions) {
    super();
    this.file = join(opts.dir, CONFIG_FILE);
    this.historyDir = join(opts.dir, HISTORY_DIR);
    this.log = opts.log ?? silent;
    this.historyLimit = opts.historyLimit ?? HISTORY_LIMIT;
  }

  get(): Config {
    if (!this.current) throw new Error('ConfigStore.load() has not run');
    return this.current;
  }

  /**
   * Loads the file, or writes the default config if it doesn't exist. A file that fails
   * validation at startup is moved aside to `config.invalid-<time>.json` and replaced
   * with the default, so the daemon always starts.
   */
  async load(): Promise<Config> {
    await mkdir(this.historyDir, { recursive: true, mode: 0o700 });
    let text: string | undefined;
    try {
      text = await readFile(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (text !== undefined) {
      const checked = this.check(parseJson(text));
      if (checked.ok) {
        this.current = checked.config;
        this.lastWritten = text;
        return checked.config;
      }
      const aside = join(this.opts.dir, `config.invalid-${Date.now()}.json`);
      await rename(this.file, aside);
      this.log.error({ error: checked.error, movedTo: aside }, 'invalid config; using default');
    } else {
      this.log.info({ file: this.file }, 'no config; writing default');
    }
    const def = this.check((this.opts.defaults ?? defaultConfig)());
    if (!def.ok) throw new Error(`Default config is invalid: ${def.error}`);
    await this.write(def.config);
    this.current = def.config;
    return def.config;
  }

  /** Replaces the whole config. Puts are serialized so rev checks can't race. */
  put(next: unknown, expectedRev: number): Promise<PutResult> {
    const run = this.queue.then(() => this.doPut(next, expectedRev));
    this.queue = run.catch(() => {});
    return run;
  }

  private async doPut(next: unknown, expectedRev: number): Promise<PutResult> {
    const prev = this.get();
    const checked = this.check(next);
    if (!checked.ok) return { ok: false, code: 'invalid', error: checked.error };
    if (expectedRev !== prev.rev) return { ok: false, code: 'conflict', current: prev };

    const config: Config = { ...checked.config, rev: prev.rev + 1 };
    await atomicWrite(join(this.historyDir, `${prev.rev}.json`), serialize(prev));
    await this.write(config);
    this.current = config;
    await this.pruneHistory();
    this.emit('change', config, 'put');
    return { ok: true, config };
  }

  /** The action saved on a tile, looked up across every profile and page. */
  resolveTileAction(tileId: string): TileAction | undefined {
    return this.findTile(tileId)?.action;
  }

  /** A saved tile by id, across every profile and page. */
  findTile(tileId: string): Tile | undefined {
    for (const profile of this.get().profiles) {
      for (const page of profile.pages) {
        const tile = page.tiles.find((t) => t.id === tileId);
        if (tile) return tile;
      }
    }
    return undefined;
  }

  /** Saved versions (`history/<rev>.json`), newest first, with when each was replaced. */
  async listHistory(): Promise<{ rev: number; savedAt: string }[]> {
    const revs = await this.historyRevs();
    const out: { rev: number; savedAt: string }[] = [];
    for (const rev of revs) {
      try {
        const { mtime } = await stat(join(this.historyDir, `${rev}.json`));
        out.push({ rev, savedAt: mtime.toISOString() });
      } catch {
        // Pruned meanwhile.
      }
    }
    return out;
  }

  /**
   * One saved version, checked against the schema only (restoring it is a normal `put`,
   * which checks every action too). `null` when there is no such file.
   */
  async readHistory(
    rev: number,
  ): Promise<{ ok: true; config: Config } | { ok: false; error: string } | null> {
    if (!Number.isSafeInteger(rev) || rev < 0) return null;
    let text: string;
    try {
      text = await readFile(join(this.historyDir, `${rev}.json`), 'utf8');
    } catch {
      return null;
    }
    const parsed = Config.safeParse(parseJson(text));
    return parsed.success
      ? { ok: true, config: parsed.data }
      : { ok: false, error: schemaError(parsed.error) };
  }

  /** Starts reloading on external (hand) edits. Resolves once the watcher is ready. */
  async watch(): Promise<void> {
    if (this.watcher) return;
    const stability = this.opts.watchStabilityMs ?? 150;
    this.watcher = watch(this.opts.dir, {
      depth: 0,
      ignoreInitial: true,
      ignored: (path) => path !== this.opts.dir && path !== this.file,
      awaitWriteFinish: { stabilityThreshold: stability, pollInterval: 25 },
    });
    this.watcher.on('add', () => this.onExternalChange());
    this.watcher.on('change', () => this.onExternalChange());
    await new Promise<void>((resolve) => this.watcher!.once('ready', () => resolve()));
  }

  async close(): Promise<void> {
    await this.watcher?.close();
    this.watcher = undefined;
    await this.queue;
  }

  private onExternalChange(): void {
    this.queue = this.queue.then(() => this.reloadFromDisk()).catch(() => {});
  }

  private async reloadFromDisk(): Promise<void> {
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch {
      return;
    }
    if (text === this.lastWritten) return;
    const checked = this.check(parseJson(text));
    if (!checked.ok) {
      this.log.warn({ error: checked.error }, 'ignoring invalid external config edit');
      return;
    }
    this.lastWritten = text;
    // Hand edits rarely bump rev; always move forward so clients see a new revision.
    const prev = this.get();
    const config: Config = { ...checked.config, rev: Math.max(checked.config.rev, prev.rev + 1) };
    this.current = config;
    this.log.info({ rev: config.rev }, 'config reloaded from disk');
    this.emit('change', config, 'external');
  }

  private check(input: unknown): Check {
    const parsed = Config.safeParse(input);
    if (!parsed.success) return { ok: false, error: schemaError(parsed.error) };
    for (const profile of parsed.data.profiles) {
      for (const page of profile.pages) {
        for (const tile of page.tiles) {
          if (!tile.action) continue;
          const r = this.opts.validateAction(tile.action.connector, tile.action.params);
          if (!r.ok) return { ok: false, error: `tile ${tile.id}: ${r.error}` };
        }
      }
    }
    return { ok: true, config: parsed.data };
  }

  private async write(config: Config): Promise<void> {
    const text = serialize(config);
    await atomicWrite(this.file, text, this.opts.fs);
    this.lastWritten = text;
  }

  /** Revs in `history/`, newest first. */
  private async historyRevs(): Promise<number[]> {
    return (await readdir(this.historyDir))
      .map((f) => /^(\d+)\.json$/.exec(f)?.[1])
      .filter((r): r is string => r !== undefined)
      .map(Number)
      .sort((a, b) => b - a);
  }

  private async pruneHistory(): Promise<void> {
    const revs = await this.historyRevs();
    for (const rev of revs.slice(this.historyLimit)) {
      await unlink(join(this.historyDir, `${rev}.json`)).catch(() => {});
    }
  }
}

/** `path: message` of the first schema problem. */
function schemaError(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  const issue = error.issues[0];
  return `${issue?.path.join('.') || 'config'}: ${issue?.message ?? 'invalid'}`;
}

function serialize(config: Config): string {
  return JSON.stringify(config, null, 2) + '\n';
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
