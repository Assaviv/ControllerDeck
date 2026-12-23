import { z } from 'zod';
import { TileTypeInfo } from './tiles.js';

// The connector catalog: what the builder (03/05) can choose from, and how to draw its forms.

const reqId = z.string().min(1).max(64);

/**
 * UI hints a plain JSON Schema can't express. Set on a zod field with `.meta({ widget })`;
 * the catalog's JSON Schema carries it as `"x-widget"`.
 */
export const Widget = z.enum([
  'app-picker',
  'script-picker',
  'key-combo',
  'folder',
  'sequence',
  // Filled on the deck from its own copy of the config (03/06).
  'page-picker',
  'profile-picker',
]);

/** Short, safe identifier: `[a-z][a-z0-9.-]*`, used for icons and categories. */
const token = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9.-]*$/);

/** Per field, the values that the PC can't do, each with a short reason. */
export const ChoiceReasons = z.record(
  z.string().max(64),
  z.record(z.string().max(64), z.string().min(1).max(200)),
);

export const CatalogEntry = z.strictObject({
  id: z.string().max(64),
  title: z.string().max(80),
  category: z.string().max(40),
  /** An icon name the deck knows (lucide-style, e.g. `globe`). */
  icon: token,
  description: z.string().max(300),
  /** JSON Schema (draft 2020-12) for the connector's params, with `x-widget` hints. */
  paramsSchema: z.record(z.string(), z.unknown()),
  /** Param fields whose choices come from `catalog.options`. */
  optionFields: z.array(z.string().max(64)),
  /**
   * Why the PC can't run it now, e.g. the GNOME extension is off. Such an action stays valid in a
   * layout. Absent when it can run.
   */
  unavailable: z.string().min(1).max(200).optional(),
  /** The same for some values of a field only. They stay valid in a layout too. */
  unavailableChoices: ChoiceReasons.optional(),
});

export const OptionItem = z.strictObject({
  value: z.string().max(512),
  label: z.string().max(200),
  icon: z.string().max(512).optional(),
});

/** S→C, sent right after `hello.ok`. */
export const Catalog = z.strictObject({
  type: z.literal('catalog'),
  connectors: z.array(CatalogEntry),
  /** The tile add-on types this daemon accepts in a config (05/01). */
  tileTypes: z.array(TileTypeInfo).max(64),
});

/** C→S: the choices for one picker field (`apps.launch` → `app`). */
export const CatalogOptions = z.strictObject({
  type: z.literal('catalog.options'),
  reqId,
  connector: z.string().max(64),
  field: z.string().min(1).max(64),
  /**
   * Folder fields (`x-widget: folder`) only: list the sub-folders of this folder (`~`, `~/…`
   * or absolute, must be inside `$HOME`). Items are `{value: '~/…', label: name}`.
   */
  path: z.string().min(1).max(4096).optional(),
});

/** S→C answer to `catalog.options`. On failure `items` is empty and `error` says why. */
export const CatalogOptionsResult = z.strictObject({
  type: z.literal('catalog.options.result'),
  reqId,
  items: z.array(OptionItem).max(1000),
  error: z.string().max(200).optional(),
});

type Limits = Pick<CatalogEntry, 'paramsSchema' | 'unavailable' | 'unavailableChoices'>;

/** The reason of the first field whose value (or default) the PC can't do. */
function choiceReason({ unavailableChoices, paramsSchema }: Limits, params: unknown) {
  for (const [field, reasons] of Object.entries(unavailableChoices ?? {})) {
    const fields = paramsSchema.properties as Record<string, { default?: unknown }> | undefined;
    const value = (params as Record<string, unknown> | null)?.[field] ?? fields?.[field]?.default;
    if (typeof value === 'string' && Object.hasOwn(reasons, value)) return reasons[value];
  }
  return undefined;
}

/**
 * Why the PC can't run this action now, from the entries of the catalog (`entryOf` a connector).
 * A sequence that stops at the first failed step can't run when one of its steps can't.
 */
export function unavailableReason(
  action: { connector?: unknown; params?: unknown },
  entryOf: (connector: string) => Limits | undefined,
): string | undefined {
  if (typeof action.connector !== 'string') return undefined;
  const entry = entryOf(action.connector);
  const own = entry && (entry.unavailable ?? choiceReason(entry, action.params));
  if (own !== undefined || action.connector !== 'flow.sequence') return own;
  const { steps, stopOnError } = (action.params ?? {}) as Record<string, unknown>;
  if (!Array.isArray(steps) || stopOnError === false) return undefined;
  for (const [i, step] of steps.entries()) {
    const reason = unavailableReason((step ?? {}) as typeof action, entryOf);
    if (reason !== undefined) return `step ${i + 1}: ${reason}`;
  }
  return undefined;
}

export type ChoiceReasons = z.infer<typeof ChoiceReasons>;
export type Widget = z.infer<typeof Widget>;
export type CatalogEntry = z.infer<typeof CatalogEntry>;
export type OptionItem = z.infer<typeof OptionItem>;
export type Catalog = z.infer<typeof Catalog>;
export type CatalogOptions = z.infer<typeof CatalogOptions>;
export type CatalogOptionsResult = z.infer<typeof CatalogOptionsResult>;
