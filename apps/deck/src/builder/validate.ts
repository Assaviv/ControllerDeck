import { z } from 'zod';
import {
  TILE_TYPES,
  isTileType,
  type CatalogEntry,
  type Config,
  type Tile,
} from '@controllerdeck/protocol';
import { comboError } from './keys';
import { brokenPageLinks } from './pages';

// Client-side checks of a tile action against its connector's JSON Schema (from the
// catalog), for instant inline errors. zod 4 builds the validator from the schema, so the
// rules are the daemon's own. The daemon still validates everything again on save (folders
// that must exist, "workspace or direction", …).

/** The subset of JSON Schema the catalog uses. */
export interface JsonSchema {
  type?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  format?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  'x-widget'?: string;
}

/** Field path → message, e.g. `combo` or `steps.1.params.text`. `''` is the whole action. */
export type FieldErrors = Record<string, string>;

export type Lookup = (id: string) => CatalogEntry | undefined;

export const schemaOf = (entry: CatalogEntry) => entry.paramsSchema as JsonSchema;

/** Params pre-filled with the schema's defaults (the form shows them; the user can change). */
export function defaultsFor(entry: CatalogEntry): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const schema = schemaOf(entry);
  for (const [k, p] of Object.entries(schema.properties ?? {})) {
    if (p.default !== undefined) out[k] = structuredClone(p.default);
    // A required list (sequence steps) starts empty, ready for "Add".
    else if (p.type === 'array' && schema.required?.includes(k)) out[k] = [];
  }
  return out;
}

// Keyed by the entry object, not its id: a new catalog from the PC (e.g. after a daemon
// update adds a field) must get a new validator, not the one built from the cached catalog.
const validators = new WeakMap<CatalogEntry, z.ZodType>();
function validatorFor(entry: CatalogEntry): z.ZodType | null {
  const cached = validators.get(entry);
  if (cached) return cached;
  try {
    const v = z.fromJSONSchema(entry.paramsSchema as Parameters<typeof z.fromJSONSchema>[0]);
    validators.set(entry, v);
    return v;
  } catch {
    return null; // A schema zod can't read: leave it to the daemon.
  }
}

/** Plain-language message for one zod issue. */
function friendly(issue: z.core.$ZodIssue): string {
  const n = (v: unknown) => Number(v);
  switch (issue.code) {
    case 'invalid_type':
      return issue.input === undefined ? 'Required' : `Expected ${issue.expected}`;
    case 'too_small':
      if (issue.origin === 'string') {
        return n(issue.minimum) <= 1 ? 'Required' : `At least ${issue.minimum} characters`;
      }
      if (issue.origin === 'array') {
        return n(issue.minimum) === 1 ? 'Add at least one step' : `Add at least ${issue.minimum}`;
      }
      return `Must be ${issue.minimum} or more`;
    case 'too_big':
      if (issue.origin === 'string') return `At most ${issue.maximum} characters`;
      if (issue.origin === 'array') return `At most ${issue.maximum} steps`;
      return `Must be ${issue.maximum} or less`;
    case 'invalid_value':
      return 'Choose one of the options';
    case 'invalid_format':
      if (issue.format === 'url') return 'Enter a full web address, like https://example.com';
      if (issue.format === 'regex') return 'Contains characters that are not allowed';
      return 'Invalid format';
    case 'unrecognized_keys':
      return `Unknown setting: ${issue.keys.join(', ')}`;
    default:
      return issue.message;
  }
}

/**
 * All problems with `params` for connector `entry`, by field path. Nested sequence steps
 * are checked against their own connectors (`lookup`), with paths like `steps.0.params.x`.
 */
export function validateParams(
  entry: CatalogEntry,
  params: Record<string, unknown>,
  lookup: Lookup,
  prefix = '',
): FieldErrors {
  const errors: FieldErrors = {};
  const put = (path: string, msg: string) => {
    const key = prefix + path;
    if (!(key in errors)) errors[key] = msg;
  };
  const schema = schemaOf(entry);
  const props = schema.properties ?? {};

  // Checks zod can't express from the JSON Schema alone.
  for (const [k, p] of Object.entries(props)) {
    const v = params[k];
    if (schema.required?.includes(k) && p.type === 'string' && v === '') put(k, 'Required');
    if (p['x-widget'] === 'key-combo' && typeof v === 'string') {
      const e = comboError(v);
      if (e) put(k, e);
    }
    if (p['x-widget'] === 'sequence' && Array.isArray(v)) {
      v.forEach((step: unknown, i) => {
        const s = (step ?? {}) as Record<string, unknown>;
        if ('delayMs' in s) return;
        const nested = typeof s.connector === 'string' ? lookup(s.connector) : undefined;
        if (!nested) return put(`${k}.${i}.connector`, 'Choose an action for this step');
        Object.assign(
          errors,
          validateParams(
            nested,
            (s.params ?? {}) as Record<string, unknown>,
            lookup,
            `${prefix}${k}.${i}.params.`,
          ),
        );
      });
    }
  }

  const v = validatorFor(entry);
  const r = v?.safeParse(params);
  if (r && !r.success) {
    for (const issue of r.error.issues) put(issue.path.map(String).join('.'), friendly(issue));
  }
  return errors;
}

/** The tile's type is unknown or its props don't match the type's schema (protocol tiles.ts). */
export function tilePropsProblem(tile: Pick<Tile, 'type' | 'props'>): string | undefined {
  if (!isTileType(tile.type)) return `Unknown tile type "${tile.type}"`;
  const r = TILE_TYPES[tile.type].propsSchema.safeParse(tile.props);
  const issue = r.error?.issues[0];
  if (!issue) return undefined;
  const path = ['props', ...issue.path.map(String)].join('.');
  return `${path}: ${friendly(issue)}`;
}

/**
 * The first problem of each tile in the draft, by tile id: props that don't fit the tile's
 * type, then the action. Includes "Go to page" buttons whose page / profile was deleted.
 */
export function invalidTiles(config: Config | null, lookup: Lookup): Map<string, string> {
  const out = new Map<string, string>();
  const broken = config ? brokenPageLinks(config) : new Map<string, string>();
  for (const profile of config?.profiles ?? []) {
    for (const page of profile.pages) {
      for (const tile of page.tiles) {
        const props = tilePropsProblem(tile);
        if (props) {
          out.set(tile.id, props);
          continue;
        }
        if (!tile.action) continue;
        const link = broken.get(tile.id);
        if (link) {
          out.set(tile.id, link);
          continue;
        }
        const entry = lookup(tile.action.connector);
        if (!entry) {
          out.set(tile.id, 'This action is not available on the PC');
          continue;
        }
        const errors = validateParams(entry, tile.action.params ?? {}, lookup);
        const first = Object.entries(errors)[0];
        if (first) out.set(tile.id, first[0] ? `${first[0]}: ${first[1]}` : first[1]);
      }
    }
  }
  return out;
}

/** `tile <id>: <message>` from the daemon's `config.invalid` → `{tileId, message}`. */
export function serverTileError(error: string | null): { tileId: string; message: string } | null {
  const m = error ? /^tile ([A-Za-z0-9_-]+): (.*)$/s.exec(error) : null;
  return m ? { tileId: m[1]!, message: m[2]! } : null;
}
