import type { Page, Tile } from '@controllerdeck/protocol';
import type { TileDef } from '../tiles/define';
import { TileIcon } from '../ui/icons';
import { fits, type Cell } from './layout';
import { freshId } from './pages';
import { Sheet } from './Sheet';

/** A new tile of `def` at `at`: its default size, or its minimum size when that's all that fits. */
export function newTile(def: TileDef, at: Cell, page: Page): Tile {
  const size =
    [def.defaultSize, def.minSize].find((s) => fits(page, { ...at, ...s })) ?? def.defaultSize;
  return freshId({
    id: 'new',
    type: def.type,
    pos: { ...at, ...size },
    ...(def.newLabel ? { label: def.newLabel } : {}),
    props: structuredClone(def.defaultProps ?? {}),
  });
}

/** "+" on an empty cell: the add-ons that are switched on (Settings → Add-ons). */
export function AddTileSheet(props: {
  at: Cell;
  page: Page;
  types: readonly TileDef[];
  onAdd: (tile: Tile) => void;
  onClose: () => void;
}) {
  return (
    <Sheet title="Add tile" onClose={props.onClose}>
      {props.types.length === 0 ? (
        <p className="text-slate-400">
          Every add-on is switched off. Turn one on in Settings → Add-ons.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {props.types.map((t) => (
            <li key={t.type}>
              <button
                className="flex w-full items-center gap-3 rounded-xl bg-slate-800 px-4 py-3 text-left"
                onClick={() => props.onAdd(newTile(t, props.at, props.page))}
              >
                <TileIcon name={t.icon} className="h-7 w-7 shrink-0" />
                <span>
                  <span className="block font-medium">{t.title}</span>
                  <span className="block text-sm text-slate-400">{t.description}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
