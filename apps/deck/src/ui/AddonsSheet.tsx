import type { Config, TileType, TileTypeInfo } from '@controllerdeck/protocol';
import { Sheet } from '../builder/Sheet';
import { Switch } from '../builder/form/ui';
import { TILE_DEFS, enabledTypes } from '../tiles/registry';
import { TileIcon } from './icons';

/** How many tiles of each type the config has, across every profile and page. */
export function tileCounts(config: Config | null): Map<string, number> {
  const out = new Map<string, number>();
  for (const profile of config?.profiles ?? []) {
    for (const page of profile.pages) {
      for (const t of page.tiles) out.set(t.type, (out.get(t.type) ?? 0) + 1);
    }
  }
  return out;
}

/**
 * Settings → Add-ons: switch tile types on or off. Stored in the config (`settings.enabledAddons`),
 * so it is the same on every phone. Off: not offered by "+", and existing tiles show as off.
 */
export function AddonsSheet(props: {
  config: Config | null;
  /** The types the PC accepts (catalog.tileTypes); null until the catalog arrives. */
  pcTypes: readonly TileTypeInfo[] | null;
  /** Saves a change to the PC; undefined while that's not possible (offline, saving). */
  onToggle?: (type: TileType, on: boolean) => void;
  onClose: () => void;
}) {
  const enabled = enabledTypes(props.config);
  const counts = tileCounts(props.config);
  return (
    <Sheet title="Add-ons" onClose={props.onClose} wide>
      <p className="mb-3 text-sm text-slate-400">
        Tile types you can add with “+”. Shared by every phone connected to this PC.
      </p>
      {!props.onToggle && (
        <p className="mb-3 rounded-xl bg-slate-800 px-3 py-2 text-sm text-slate-300">
          Connect to the PC to change add-ons.
        </p>
      )}
      <ul className="grid gap-2 land:grid-cols-2 md:grid-cols-2">
        {TILE_DEFS.map((d) => {
          const on = enabled.has(d.type);
          const onPc = !props.pcTypes || props.pcTypes.some((t) => t.type === d.type);
          const n = counts.get(d.type) ?? 0;
          return (
            <li key={d.type} className="flex items-start gap-3 rounded-xl bg-slate-800 p-3">
              <TileIcon name={d.icon} className="mt-0.5 h-7 w-7 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{d.title}</div>
                <p className="text-sm text-slate-400">{d.description}</p>
                {n > 0 && (
                  <p className="mt-1 text-xs text-slate-500">
                    {n} {n === 1 ? 'tile' : 'tiles'} in your layout
                    {on ? '' : ' (shown as off)'}
                  </p>
                )}
                {!onPc && (
                  <p className="mt-1 text-xs text-amber-300">
                    The PC doesn't support this yet: update ControllerDeck on the PC.
                  </p>
                )}
              </div>
              <Switch
                checked={on}
                label={d.title}
                disabled={!props.onToggle}
                onChange={(v) => props.onToggle?.(d.type, v)}
              />
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
