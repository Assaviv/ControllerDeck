import type { Config, PageLinkProps, Tile } from '@controllerdeck/protocol';
import { useConfig } from '../../state/config';
import { tileSurface } from '../../ui/colors';
import { ButtonFace } from '../button/Button';
import { useTilePress } from '../usePress';
import type { TilePreviewProps, TileRenderProps } from '../define';

/** The name of the page or profile a link opens; undefined when it is unset or deleted. */
function targetName(config: Config | null, { pageId, profileId }: PageLinkProps) {
  const profiles = config?.profiles ?? [];
  return pageId
    ? profiles.flatMap((p) => p.pages).find((g) => g.id === pageId)?.name
    : profiles.find((p) => p.id === profileId)?.name;
}

/** Icon and label; without a label, the name of where it goes. */
export function PageLinkFace({ tile, compact }: TilePreviewProps) {
  const name = useConfig((s) => targetName(s.draft ?? s.config, tile.props));
  const shown = {
    ...tile,
    icon: tile.icon ?? 'book-open',
    label: tile.label || name || 'Pick a page',
  };
  return <ButtonFace tile={shown} compact={compact} />;
}

/** The same press (feedback, sounds) as a button with a "Go to page" action. */
const asButton = (tile: Tile): Tile => ({
  ...tile,
  action: { connector: 'flow.page', params: tile.props },
});

/** Switches page on this phone only, so it isn't disabled while the PC is away. */
export function PageLink({ tile, host, onNavigate }: TileRenderProps) {
  const { attach, attributes, listeners, style, lifted } = host;
  const { flash, flashCls, press } = useTilePress(asButton(tile), onNavigate);
  const { pageId, profileId } = tile.props as PageLinkProps;
  const unset = !pageId && !profileId;
  const surface = tileSurface(tile);
  return (
    <button
      ref={attach}
      {...attributes}
      {...listeners}
      onClick={unset ? undefined : press}
      aria-disabled={unset || undefined}
      style={{ ...style, ...surface.style, touchAction: 'manipulation' }}
      data-flash={flash}
      className={`flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 rounded-3xl transition-[transform,filter] duration-100 active:scale-[0.93] active:brightness-125 aria-disabled:opacity-40 aria-disabled:saturate-50 ${surface.text} ${flashCls} ${lifted ? 'opacity-30' : ''}`}
    >
      <PageLinkFace tile={tile} />
    </button>
  );
}
