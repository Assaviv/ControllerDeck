import { nanoid } from 'nanoid';
import type { Tile } from '@controllerdeck/protocol';
import type { Cell } from './layout';
import { Sheet } from './Sheet';

/** Tile types offered by "+". Hard-coded to Button until the add-on registry (05/01). */
export const TILE_TYPES = [{ type: 'button', name: 'Button', hint: 'Runs an action when tapped' }];

export function newTile(type: string, at: Cell): Tile {
  return { id: nanoid(), type, pos: { x: at.x, y: at.y, w: 1, h: 1 }, label: 'New', props: {} };
}

export function AddTileSheet(props: {
  at: Cell;
  onAdd: (tile: Tile) => void;
  onClose: () => void;
}) {
  return (
    <Sheet title="Add tile" onClose={props.onClose}>
      <ul className="flex flex-col gap-2">
        {TILE_TYPES.map((t) => (
          <li key={t.type}>
            <button
              className="w-full rounded-xl bg-slate-800 px-4 py-3 text-left"
              onClick={() => props.onAdd(newTile(t.type, props.at))}
            >
              <div className="font-medium">{t.name}</div>
              <div className="text-sm text-slate-400">{t.hint}</div>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
