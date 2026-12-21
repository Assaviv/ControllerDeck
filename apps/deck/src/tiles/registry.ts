import {
  TILE_TYPE_IDS,
  enabledTileTypes,
  type Config,
  type TileType,
  type TileTypeInfo,
} from '@controllerdeck/protocol';
import type { TileDef } from './define';

// Every folder `tiles/<type>/index.ts` is a tile add-on (default export: `defineTile(…)`).
// `import.meta.glob` with `eager` is resolved by Vite at build time into plain static imports,
// and vitest runs the same Vite transform, so the app and the tests see the same list with no
// index file to keep in sync. Adding a type = adding its folder (plus its TILE_TYPES entry).
const modules = import.meta.glob<TileDef>('./*/index.ts', { eager: true, import: 'default' });

/** Registered types, in TILE_TYPES order (the add sheet and Settings list them so). */
export const TILE_DEFS: readonly TileDef[] = Object.values(modules).sort(
  (a, b) => TILE_TYPE_IDS.indexOf(a.type) - TILE_TYPE_IDS.indexOf(b.type),
);

const byType = new Map<string, TileDef>(TILE_DEFS.map((d) => [d.type, d]));

/** The add-on for `type`; undefined for a type this deck doesn't know. */
export const tileDef = (type: string): TileDef | undefined => byType.get(type);

/** The types switched on in this config (Settings → Add-ons). */
export function enabledTypes(config: Pick<Config, 'settings'> | null): ReadonlySet<string> {
  return enabledTileTypes(config?.settings ?? {});
}

/**
 * What the add-tile sheet offers: on, and accepted by the PC. Until the PC's catalog arrives
 * (`pcTypes` null) the deck's own list is trusted; the daemon still validates on save.
 */
export function addableTypes(
  enabled: ReadonlySet<string>,
  pcTypes: readonly TileTypeInfo[] | null,
): TileDef[] {
  return TILE_DEFS.filter(
    (d) => enabled.has(d.type) && (!pcTypes || pcTypes.some((t) => t.type === d.type)),
  );
}

/** The config with add-on `type` switched on or off (writes the full list from then on). */
export function setAddonEnabled(config: Config, type: TileType, on: boolean): Config {
  const now = new Set(enabledTypes(config));
  if (on) now.add(type);
  else now.delete(type);
  const enabledAddons = TILE_TYPE_IDS.filter((t) => now.has(t));
  return { ...config, settings: { ...config.settings, enabledAddons } };
}

/** Why a tile is shown inert on the deck, or null when it works. */
export function inertReason(type: string, enabled: ReadonlySet<string>): 'off' | 'unknown' | null {
  if (!tileDef(type)) return 'unknown';
  return enabled.has(type) ? null : 'off';
}
