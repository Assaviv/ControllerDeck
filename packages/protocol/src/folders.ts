import type { Config, Page, Tile } from './config.js';

// Folders (05/06): a `folder` tile keeps a whole nested page in `props.page`. Everything that
// looks at "all tiles" goes through these helpers, so tiles inside folders are never skipped.
// Types only from config.ts: status.ts and tiles.ts (which config.ts imports) can use this.

/** Folders inside folders: at most this many levels below a page. */
export const MAX_FOLDER_DEPTH = 3;

/** The grid inside a folder tile; undefined for every other tile. */
export function folderPage(tile: Pick<Tile, 'type' | 'props'>): Page | undefined {
  return tile.type === 'folder' ? (tile.props as { page?: Page }).page : undefined;
}

/** Every tile on a page, including those inside its folders (a folder before its contents). */
export function* tilesOnPage(page: Page): Generator<Tile> {
  for (const tile of page.tiles) {
    yield tile;
    const inner = folderPage(tile);
    if (inner) yield* tilesOnPage(inner);
  }
}

/** Every tile in the config: all profiles, pages and folders. */
export function* allTiles(config: Pick<Config, 'profiles'>): Generator<Tile> {
  for (const profile of config.profiles) for (const page of profile.pages) yield* tilesOnPage(page);
}

/** The page with `f` applied to every tile, contents of a folder before the folder itself. */
export function mapTiles(page: Page, f: (tile: Tile) => Tile): Page {
  return {
    ...page,
    tiles: page.tiles.map((tile) => {
      const inner = folderPage(tile);
      return f(inner ? withFolderPage(tile, mapTiles(inner, f)) : tile);
    }),
  };
}

/** The folder tile with `page` as its contents. */
export const withFolderPage = (tile: Tile, page: Page): Tile => ({
  ...tile,
  props: { ...tile.props, page },
});
