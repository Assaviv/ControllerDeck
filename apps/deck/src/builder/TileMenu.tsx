import type { Tile } from '@controllerdeck/protocol';
import { Sheet } from './Sheet';

/** Temporary per-tile menu in edit mode; the tile inspector (03/04) replaces it. */
export function TileMenu(props: { tile: Tile; onDelete: () => void; onClose: () => void }) {
  return (
    <Sheet title={props.tile.label || 'Tile'} onClose={props.onClose}>
      <div className="flex flex-col gap-2">
        <button className="w-full rounded-xl bg-rose-600 py-3 font-medium" onClick={props.onDelete}>
          Delete tile
        </button>
        <button className="w-full rounded-xl bg-slate-800 py-3" onClick={props.onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}
