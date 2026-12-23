import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import {
  CatalogEntry,
  ConnectorId,
  OptionItem,
  unavailableReason,
  type CatalogEntry as CatalogEntryT,
  type OptionItem as OptionItemT,
} from '@controllerdeck/protocol';
import {
  ConnectorError,
  isConnector,
  type Connector,
  type ConnectorContext,
  type OptionsProvider,
} from './define.js';
import type { Platform } from '../platform/platform.js';
import { listHomeSubfolders } from './files/home-folder.js';

/** Same shape as the config store's `ActionValidator` (03/01). */
export type ValidationResult = { ok: true } | { ok: false; error: string };

export type ParseResult =
  { ok: true; connector: Connector; params: unknown } | { ok: false; error: string };

const MAX_ERROR = 200;
const clip = (s: string) => (s.length > MAX_ERROR ? `${s.slice(0, MAX_ERROR - 1)}…` : s);

/** `invalid_params: url: Only http and https URLs are allowed` */
function formatIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  const where = issue && issue.path.length ? issue.path.map(String).join('.') : 'params';
  return clip(`invalid_params: ${where}: ${issue?.message ?? 'invalid'}`);
}

/** JSON Schema for the builder, with `.meta({ widget })` renamed to `x-widget`. */
export function paramsJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
    override: ({ jsonSchema }) => {
      const js = jsonSchema as Record<string, unknown>;
      if ('widget' in js) {
        js['x-widget'] = js.widget;
        delete js.widget;
      }
    },
  }) as Record<string, unknown>;
}

export class ConnectorRegistry {
  private readonly byId = new Map<string, Connector>();
  private readonly entries: CatalogEntryT[];

  /** Throws on a duplicate id, a malformed id, or a connector the catalog can't describe. */
  constructor(connectors: Iterable<Connector>) {
    for (const c of connectors) {
      if (!ConnectorId.safeParse(c.id).success) throw new Error(`Bad connector id "${c.id}"`);
      if (this.byId.has(c.id)) throw new Error(`Duplicate connector id "${c.id}"`);
      this.byId.set(c.id, c);
    }
    this.entries = [...this.byId.values()]
      .sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title))
      .map((c) =>
        CatalogEntry.parse({
          id: c.id,
          title: c.title,
          category: c.category,
          icon: c.icon,
          description: c.description,
          paramsSchema: paramsJsonSchema(c.params),
          optionFields: Object.keys(c.options ?? {}),
        }),
      );
  }

  get(id: string): Connector | undefined {
    return this.byId.get(id);
  }

  list(): Connector[] {
    return [...this.byId.values()];
  }

  /**
   * Looks the connector up and parses its params, then runs its `validate` hook (nested
   * steps are validated recursively, `depth` levels down).
   */
  parse(connector: string, params: unknown, depth = 0): ParseResult {
    const c = this.byId.get(connector);
    if (!c) return { ok: false, error: 'unknown_connector' };
    const r = c.params.safeParse(params);
    if (!r.success) return { ok: false, error: formatIssue(r.error) };
    if (c.validate) {
      const error = c.validate(r.data, {
        depth,
        validate: (id, p) => {
          const nested = this.parse(id, p, depth + 1);
          return nested.ok ? { ok: true } : { ok: false, error: nested.error };
        },
      });
      if (error !== undefined) return { ok: false, error: clip(error) };
    }
    return { ok: true, connector: c, params: r.data };
  }

  /** Returns `ctx` with `runStep` bound to this registry, for connectors that run others. */
  withSteps(ctx: ConnectorContext): ConnectorContext {
    const bound: ConnectorContext = {
      ...ctx,
      runStep: async (id, params) => {
        const r = this.parse(id, params);
        if (!r.ok) throw new ConnectorError(r.error);
        const missing = this.unavailable(id, r.params, ctx.platform);
        if (missing !== undefined) throw new ConnectorError(missing);
        await r.connector.run(r.params, bound);
      },
    };
    return bound;
  }

  /** `ActionValidator` for the config store: `validator = registry.validateAction`. */
  validateAction = (connector: string, params: unknown): ValidationResult => {
    const r = this.parse(connector, params);
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  };

  /** `entry` with what can't run on the PC now, and why. */
  private limited(entry: CatalogEntryT, platform: Platform): CatalogEntryT {
    const c = this.byId.get(entry.id);
    for (const name of c?.needs ?? []) {
      const part = platform[name];
      if (!part.ok) return { ...entry, unavailable: part.reason };
    }
    const limits = c?.limits?.(platform);
    if (limits === undefined) return entry;
    return typeof limits === 'string'
      ? { ...entry, unavailable: limits }
      : { ...entry, unavailableChoices: limits };
  }

  /** Why this action can't run on the PC now, or undefined when it can. */
  unavailable(connector: string, params: unknown, platform: Platform): string | undefined {
    return unavailableReason({ connector, params }, (id) => {
      const entry = this.entries.find((e) => e.id === id);
      return entry && this.limited(entry, platform);
    });
  }

  /**
   * Catalog entries, sorted by category then title. With `platform`, those that can't run now
   * say why.
   */
  catalog(platform?: Platform): CatalogEntryT[] {
    return platform ? this.entries.map((e) => this.limited(e, platform)) : this.entries;
  }

  /**
   * Runs a field's options provider. Errors are short strings; details go to the log.
   * With `path`, the field must be a folder field (`x-widget: folder`): lists the
   * sub-folders of `path`, which must be inside `$HOME` (`listHomeSubfolders`).
   */
  async options(
    connector: string,
    field: string,
    ctx: ConnectorContext,
    path?: string,
  ): Promise<{ ok: true; items: OptionItemT[] } | { ok: false; error: string }> {
    const c = this.byId.get(connector);
    if (!c) return { ok: false, error: 'unknown_connector' };
    if (path !== undefined) {
      const entry = this.entries.find((e) => e.id === connector);
      const props = (entry?.paramsSchema.properties ?? {}) as Record<
        string,
        Record<string, unknown>
      >;
      if (!Object.hasOwn(props, field) || props[field]?.['x-widget'] !== 'folder') {
        return { ok: false, error: 'not_a_folder_field' };
      }
      const r = listHomeSubfolders(path);
      return r.ok ? { ok: true, items: r.items } : r;
    }
    const providers = (c.options ?? {}) as Record<string, unknown>;
    const provider = Object.hasOwn(providers, field) ? providers[field] : undefined;
    if (typeof provider !== 'function') return { ok: false, error: 'unknown_field' };
    const missing = this.unavailable(connector, {}, ctx.platform);
    if (missing !== undefined) return { ok: false, error: missing };
    try {
      const items = z
        .array(OptionItem)
        .max(1000)
        .parse(await (provider as OptionsProvider)(ctx));
      return { ok: true, items };
    } catch (err) {
      ctx.log.warn({ err, connector, field }, 'options provider failed');
      return { ok: false, error: 'options_failed' };
    }
  }
}

const CONNECTOR_FILE = /\.connector\.(js|ts)$/;

/**
 * Auto-registration: imports every `*.connector.ts` (or `.js` in the build) under `dir`,
 * recursively, and registers each exported connector. No central list to edit.
 */
export async function loadRegistry(dir = import.meta.dirname): Promise<ConnectorRegistry> {
  const files = (await readdir(dir, { recursive: true }))
    .filter((f) => CONNECTOR_FILE.test(f) && !f.endsWith('.d.ts'))
    .sort();
  const found = new Set<Connector>();
  for (const file of files) {
    const mod = (await import(pathToFileURL(join(dir, file)).href)) as Record<string, unknown>;
    const exported = Object.values(mod).filter(isConnector);
    if (exported.length === 0) throw new Error(`${file} exports no connector`);
    for (const c of exported) found.add(c);
  }
  return new ConnectorRegistry(found);
}
