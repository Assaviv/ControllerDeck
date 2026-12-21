import type { Tile } from '@controllerdeck/protocol';
import { TileIcon } from '../ui/icons';
import { tileSurface } from '../ui/colors';
import type { TileHost } from './define';
import { tileDef } from './registry';

/** Why a tile can't be used: its add-on is off, or this deck doesn't know the type. */
export type InertReason = 'off' | 'unknown';

export const INERT_LABEL: Record<InertReason, string> = {
  off: 'Add-on off',
  unknown: 'Unknown tile',
};

/** The tile's face, or icon + label for a type without a deck module. */
export function TileFace({ tile, compact }: { tile: Tile; compact?: boolean }) {
  const Preview = tileDef(tile.type)?.Preview;
  if (Preview) return <Preview tile={tile} compact={compact} />;
  return (
    <>
      <TileIcon name={tile.icon} className={compact ? 'h-8 w-8' : undefined} />
      {tile.label && <span className="truncate px-1 text-sm font-semibold">{tile.label}</span>}
    </>
  );
}

/**
 * A tile on the deck that does nothing when tapped: still visible where it was (and still
 * movable by long-press), dimmed, with a label that says why.
 */
export function InertTile({
  tile,
  host,
  reason,
}: {
  tile: Tile;
  host: TileHost;
  reason: InertReason;
}) {
  const { attach, attributes, listeners, style, lifted } = host;
  const surface = tileSurface(tile);
  const name = tile.label || tileDef(tile.type)?.title || tile.type;
  return (
    <button
      type="button"
      ref={attach}
      {...attributes}
      {...listeners}
      aria-disabled="true"
      aria-label={`${name} (${INERT_LABEL[reason]})`}
      data-inert={reason}
      style={{ ...style, ...surface.style, touchAction: 'manipulation' }}
      className={`relative flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 overflow-hidden rounded-3xl ${surface.text} ${lifted ? 'opacity-30' : ''}`}
    >
      <TileFace tile={tile} />
      <span className="absolute inset-0 flex items-start justify-center bg-slate-950/65 p-2">
        <span className="truncate rounded-full bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-200">
          {INERT_LABEL[reason]}
        </span>
      </span>
    </button>
  );
}
