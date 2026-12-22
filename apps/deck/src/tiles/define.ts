import type { ComponentType, CSSProperties } from 'react';
import type { DraggableAttributes, DraggableSyntheticListeners } from '@dnd-kit/core';
import { TILE_TYPES, type Tile, type TileType } from '@controllerdeck/protocol';

// The UI half of a tile add-on (05/01). The protocol's TILE_TYPES holds the other half
// (title, description, props schema), so the daemon and the deck can't disagree on those.
// Kept apart from registry.ts: tile modules import this file, and the registry imports the
// tile modules, so putting `defineTile` in the registry would make an import cycle.

/** Where a `flow.page` button points (handled on the deck, never sent to the PC). */
export interface PageTarget {
  pageId?: string;
  profileId?: string;
}

export interface TileSize {
  w: number;
  h: number;
}

/** What the play grid puts on a tile's root element. */
export interface TileHost {
  /** Grid placement: spread into the root's `style`. */
  style: CSSProperties;
  /**
   * Long-press reorder (dnd-kit's `setNodeRef`, attributes, listeners) for the root element.
   * Destructure `host` before rendering: the React compiler lint treats an object whose
   * member is passed to `ref` as a ref, and refuses reading its other fields during render.
   */
  attach: (el: HTMLElement | null) => void;
  attributes: DraggableAttributes;
  listeners: DraggableSyntheticListeners;
  /** This tile is being dragged: its slot shows as a faint placeholder. */
  lifted: boolean;
}

/** The live tile on the deck. */
export interface TileRenderProps {
  tile: Tile;
  host: TileHost;
  /** Offline, or the config is the cached copy: presses do nothing. */
  disabled: boolean;
  /** Page switching on the phone; true when the switch happened. */
  onNavigate?: (target: PageTarget) => boolean;
  /** Opens this folder tile's grid in place of the current one. */
  onOpenFolder?: (tileId: string) => void;
}

/**
 * The tile's static face (no presses), drawn inside a caller-owned box that already has the
 * tile's colour: the edit grid, the inspector preview and the drag ghost. `compact`: the
 * small inspector preview.
 */
export interface TilePreviewProps {
  tile: Tile;
  compact?: boolean;
}

/** Type-specific settings in the inspector (above the Action section). */
export interface TileEditorProps {
  tile: Tile;
  onChange: (patch: Partial<Tile>) => void;
}

export interface TileDefInput {
  type: TileType;
  /** Icon name (ui/icons) for the add sheet and Settings → Add-ons. */
  icon: string;
  /** Size of a new tile; falls back to `minSize` when that doesn't fit where "+" was tapped. */
  defaultSize: TileSize;
  /** The editor won't shrink the tile below this. */
  minSize: TileSize;
  /** Props of a new tile; must pass the type's `propsSchema` (a test checks). */
  defaultProps?: Record<string, unknown>;
  /** Label of a new tile. None: the tile shows its own caption until the user sets one. */
  newLabel?: string;
  /** Taps run `tile.action`: the inspector shows the Action section. */
  hasAction: boolean;
  Render: ComponentType<TileRenderProps>;
  Preview: ComponentType<TilePreviewProps>;
  Editor?: ComponentType<TileEditorProps>;
}

export interface TileDef extends TileDefInput {
  title: string;
  description: string;
}

/** A tile module's default export (`tiles/<type>/index.ts`). */
export function defineTile(input: TileDefInput): TileDef {
  const { title, description } = TILE_TYPES[input.type];
  return { ...input, title, description };
}
