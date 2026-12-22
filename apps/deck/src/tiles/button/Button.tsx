import { TileIcon } from '../../ui/icons';
import { tileSurface } from '../../ui/colors';
import { useUnavailable } from '../../state/catalog';
import { useTilePress } from '../usePress';
import type { TilePreviewProps, TileRenderProps } from '../define';

/** Icon and label; the caller's box carries the colour (edit grid, inspector, drag ghost). */
export function ButtonFace({ tile, compact }: TilePreviewProps) {
  return compact ? (
    <>
      <TileIcon name={tile.icon} className="h-8 w-8" />
      {tile.label && (
        <span className="max-w-full truncate px-1 text-xs font-semibold">{tile.label}</span>
      )}
    </>
  ) : (
    <>
      <TileIcon name={tile.icon} />
      {tile.label && <span className="truncate px-1 text-sm font-semibold">{tile.label}</span>}
    </>
  );
}

/** Runs the tile's action on tap (`flow.page` switches page right here on the phone). */
export function Button({ tile, host, disabled, onNavigate }: TileRenderProps) {
  // Destructured: the React compiler lint treats an object whose member feeds `ref` as a ref.
  const { attach, attributes, listeners, style, lifted } = host;
  const { flash, flashCls, press } = useTilePress(tile, onNavigate);
  const unavailable = useUnavailable(tile.action);
  const surface = tileSurface(tile);

  return (
    <button
      ref={attach}
      {...attributes}
      {...listeners}
      onClick={press}
      // A tile without an action is not `disabled`, so it can still be long-pressed and moved.
      disabled={disabled}
      aria-disabled={!tile.action || undefined}
      // Dimmed but not disabled: the press says why.
      aria-description={unavailable}
      data-unavailable={unavailable && true}
      style={{ ...style, ...surface.style, touchAction: 'manipulation' }}
      data-flash={flash}
      data-color={surface.base}
      className={`flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 rounded-3xl transition-[transform,filter] duration-100 active:scale-[0.93] active:brightness-125 disabled:opacity-40 disabled:saturate-50 aria-disabled:opacity-40 aria-disabled:saturate-50 data-unavailable:opacity-40 data-unavailable:saturate-50 ${surface.text} ${flashCls} ${lifted ? 'opacity-30' : ''}`}
    >
      <ButtonFace tile={tile} />
    </button>
  );
}
