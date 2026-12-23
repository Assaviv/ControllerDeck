import { z } from 'zod';
import { Id } from './ids.js';
import { StatusProps } from './status.js';
import { SliderProps } from './slider.js';
import { KeyboardProps, TrackpadProps } from './input.js';

// Tile add-on types (05/01). Each type's props schema lives here, in the shared package, so
// the daemon validates a tile's `props` on `config.put` with the same rules the deck uses.
// The deck adds the UI half (icon, sizes, Render, Editor) in `apps/deck/src/tiles/`.

/**
 * A folder's nested page. Only its presence is checked here: the page itself is validated by
 * `Tile` in config.ts, which knows how deep the folder is.
 */
export const FolderProps = z.strictObject({ page: z.record(z.string(), z.unknown()) });

/**
 * Where a page-link tile goes. With both set the page wins, like `flow.page`. Neither: not set
 * up yet, the tile does nothing (like a button without an action).
 */
export const PageLinkProps = z.strictObject({
  pageId: Id.optional(),
  profileId: Id.optional(),
});
export type PageLinkProps = z.infer<typeof PageLinkProps>;

export interface TileTypeSpec {
  title: string;
  /** One or two sentences for the add-tile sheet and Settings → Add-ons. */
  description: string;
  /** Validates `Tile.props` for this type. */
  propsSchema: z.ZodType;
  /** On in a config that has never set `settings.enabledAddons`. */
  defaultEnabled: boolean;
}

export const TILE_TYPES = {
  button: {
    title: 'Button',
    description:
      'Runs an action when tapped: open an app or website, press a key combo, run a script.',
    // Label, icon, colour and action are tile fields every type shares: no props of its own.
    propsSchema: z.strictObject({}),
    defaultEnabled: true,
  },
  status: {
    title: 'Status',
    description:
      'Shows live PC state: CPU, memory, now playing, volume, a git branch, the clock or the focused app. Can also run an action when tapped.',
    propsSchema: StatusProps,
    defaultEnabled: true,
  },
  'claude-sessions': {
    title: 'Claude sessions',
    description:
      'Every Claude Code session on this PC with its state, the ones that wait for you on top. Tap one for its details.',
    propsSchema: z.strictObject({}),
    defaultEnabled: true,
  },
  slider: {
    title: 'Slider',
    description:
      'Drag to set the PC volume, screen brightness or media position, or to scroll. A bar or a dial.',
    propsSchema: SliderProps,
    // On by default like Status: it needs nothing installed beyond what the Volume button
    // already uses, and it does nothing until the user places one.
    defaultEnabled: true,
  },
  // Off by default: both drive the PC's mouse and keyboard directly, so they are opt-in.
  trackpad: {
    title: 'Trackpad',
    description:
      'Use the phone as a touchpad: drag to move the pointer, tap to click, two fingers to right-click or scroll.',
    propsSchema: TrackpadProps,
    defaultEnabled: false,
  },
  keyboard: {
    title: 'Keyboard',
    description:
      'Type text on the phone and send it to the focused window, plus quick keys like Esc, Tab and the arrows.',
    propsSchema: KeyboardProps,
    defaultEnabled: false,
  },
  folder: {
    title: 'Folder',
    description:
      'Opens a grid of its own, for tiles you want one tap away. In edit mode, tap it to edit what is inside.',
    propsSchema: FolderProps,
    defaultEnabled: true,
  },
  'page-link': {
    title: 'Page link',
    description: 'Jumps to another page or profile on the phone.',
    propsSchema: PageLinkProps,
    defaultEnabled: true,
  },
} as const satisfies Record<string, TileTypeSpec>;

export type TileType = keyof typeof TILE_TYPES;

export const TILE_TYPE_IDS = Object.keys(TILE_TYPES) as [TileType, ...TileType[]];

export const isTileType = (type: string): type is TileType => Object.hasOwn(TILE_TYPES, type);

/** Which tile types are switched on: `settings.enabledAddons`, or each type's default. */
export function enabledTileTypes(settings: { enabledAddons?: readonly string[] }): Set<TileType> {
  if (settings.enabledAddons) return new Set(settings.enabledAddons.filter(isTileType));
  return new Set(TILE_TYPE_IDS.filter((t) => TILE_TYPES[t].defaultEnabled));
}

/** What the daemon tells the deck about each type it knows (`catalog.tileTypes`). */
export const TileTypeInfo = z.strictObject({
  type: z.string().max(32),
  title: z.string().max(80),
  description: z.string().max(300),
  defaultEnabled: z.boolean(),
});

export function tileTypeInfos(): TileTypeInfo[] {
  return TILE_TYPE_IDS.map((type) => {
    const { title, description, defaultEnabled } = TILE_TYPES[type];
    return { type, title, description, defaultEnabled };
  });
}

export type TileTypeInfo = z.infer<typeof TileTypeInfo>;
