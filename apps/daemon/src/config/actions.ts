import type { z } from 'zod';

/**
 * How the config store checks a tile action. Injected so the store doesn't depend on the
 * connector registry: 02-core-connectors/01 swaps in an adapter over the real registry.
 */
export type ActionValidator = (
  connector: string,
  params: unknown,
) => { ok: true } | { ok: false; error: string };

/** Anything with a zod params schema (the skeleton's connector map, later the registry). */
export interface ParamsSchemaOwner {
  params: z.ZodType;
}

/** Default adapter: looks the connector up by id and `safeParse`s its params. */
export function validatorFromConnectors(
  connectors: ReadonlyMap<string, ParamsSchemaOwner> | Readonly<Record<string, ParamsSchemaOwner>>,
): ActionValidator {
  const lookup =
    connectors instanceof Map
      ? (id: string) => connectors.get(id)
      : (id: string) =>
          Object.hasOwn(connectors, id)
            ? (connectors as Record<string, ParamsSchemaOwner>)[id]
            : undefined;
  return (connector, params) => {
    const def = lookup(connector);
    if (!def) return { ok: false, error: `Unknown connector ${connector}` };
    const parsed = def.params.safeParse(params);
    if (parsed.success) return { ok: true };
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length ? issue.path.join('.') : 'params';
    return { ok: false, error: `${connector}: ${where}: ${issue?.message ?? 'invalid'}` };
  };
}
