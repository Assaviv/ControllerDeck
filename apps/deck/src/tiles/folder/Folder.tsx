import { folderPage, type Tile } from '@controllerdeck/protocol';
import * as haptics from '../../device/haptics';
import * as sound from '../../device/sound';
import { TileIcon, isEmojiIcon } from '../../ui/icons';
import { tileSurface } from '../../ui/colors';
import { folderName } from '../../state/nav';
import type { TilePreviewProps, TileRenderProps } from '../define';

/** The first four tiles in reading order, as small chips in their own colour. */
function Chips({ tile, compact }: TilePreviewProps) {
  const first = [...(folderPage(tile)?.tiles ?? [])]
    .sort((a, b) => a.pos.y - b.pos.y || a.pos.x - b.pos.x)
    .slice(0, 4);
  const chip = (t: Tile) => {
    const surface = tileSurface(t);
    return (
      <span
        key={t.id}
        data-testid="folder-chip"
        className={`flex min-h-0 items-center justify-center overflow-hidden rounded-md ${surface.text}`}
        style={{ ...surface.style, boxShadow: undefined }}
      >
        {isEmojiIcon(t.icon) ? (
          <span className="text-sm leading-none">{t.icon}</span>
        ) : t.icon ? (
          <TileIcon name={t.icon} className="h-3.5 w-3.5" />
        ) : (
          <span className="text-xs font-semibold">{t.label?.slice(0, 1)}</span>
        )}
      </span>
    );
  };
  return (
    <span
      aria-hidden
      className={`grid aspect-square shrink-0 grid-cols-2 grid-rows-2 gap-1 rounded-xl bg-black/25 p-1 ${compact ? 'h-10' : 'h-14 max-h-[55%]'}`}
    >
      {first.map(chip)}
    </span>
  );
}

/** The folder's own icon if it has one, else a preview of what is inside; and its name. */
export function FolderFace({ tile, compact }: TilePreviewProps) {
  return (
    <>
      {tile.icon ? (
        <TileIcon name={tile.icon} className={compact ? 'h-8 w-8' : undefined} />
      ) : (
        <Chips tile={tile} compact={compact} />
      )}
      <span className={`max-w-full truncate px-1 font-semibold ${compact ? 'text-xs' : 'text-sm'}`}>
        {folderName(tile)}
      </span>
    </>
  );
}

/** Opens the folder's grid on this phone; needs no connection, so it works offline too. */
export function Folder({ tile, host, onOpenFolder }: TileRenderProps) {
  const { attach, attributes, listeners, style, lifted } = host;
  const surface = tileSurface(tile);
  return (
    <button
      ref={attach}
      {...attributes}
      {...listeners}
      onClick={() => {
        haptics.tap();
        sound.press();
        onOpenFolder?.(tile.id);
      }}
      style={{ ...style, ...surface.style, touchAction: 'manipulation' }}
      className={`flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 overflow-hidden rounded-3xl transition-[transform,filter] duration-100 active:scale-[0.93] active:brightness-125 ${surface.text} ${lifted ? 'opacity-30' : ''}`}
    >
      <FolderFace tile={tile} />
    </button>
  );
}
