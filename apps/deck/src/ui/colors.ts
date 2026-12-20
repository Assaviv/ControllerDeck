import type { CSSProperties } from 'react';
import type { Tile, TileAction } from '@controllerdeck/protocol';

// Tile colours. A tile without an explicit `tile.color` gets a vivid colour from what it
// does (its connector, sometimes a param), so a deck is colourful with no setup. An
// explicit colour picked in the inspector always wins.

/** The vivid palette: inspector presets and the automatic colours use the same values. */
export const PALETTE = {
  red: '#ef4444',
  rose: '#f43f5e',
  orange: '#f97316',
  coral: '#d97757',
  amber: '#f59e0b',
  yellow: '#eab308',
  lime: '#84cc16',
  emerald: '#10b981',
  teal: '#14b8a6',
  cyan: '#06b6d4',
  sky: '#0ea5e9',
  blue: '#3b82f6',
  indigo: '#6366f1',
  violet: '#8b5cf6',
  purple: '#a855f7',
  fuchsia: '#d946ef',
  pink: '#ec4899',
  graphite: '#3f4652',
} as const;

export type PaletteName = keyof typeof PALETTE;

/** Sequence tiles: a rainbow instead of one hue. */
export const RAINBOW = 'rainbow';
const RAINBOW_GRADIENT =
  'linear-gradient(135deg, #f43f5e 0%, #f97316 25%, #eab308 45%, #10b981 65%, #3b82f6 82%, #8b5cf6 100%)';
/** Tiles with no action: neutral. */
const NEUTRAL = '#475569';

const P = PALETTE;

const SEARCH_ENGINES: Record<string, string> = {
  google: P.blue,
  github: '#24292f',
  youtube: '#ff0033',
  stackoverflow: '#f48024',
  npm: '#cb3837',
  mdn: P.indigo,
};

const BY_CONNECTOR: Record<string, string> = {
  'web.open': P.blue,
  'keys.combo': P.violet,
  'keys.type': P.purple,
  'apps.launch': P.emerald,
  'files.open-folder': '#22c55e',
  'terminal.new': P.teal,
  'claude.open': P.coral,
  'dev.open-in-vscode': '#007acc',
  'media.control': P.fuchsia,
  'audio.volume': P.cyan,
  'audio.mic-mute': '#0891b2',
  'system.lock': P.rose,
  'system.screenshot': P.purple,
  'system.brightness': P.amber,
  'system.notify': P.orange,
  'clipboard.paste': P.lime,
  'clipboard.to-phone': '#65a30d',
  'scripts.run': P.yellow,
  'flow.sequence': RAINBOW,
  // Navigation, not an action on the PC: a calm slate-blue.
  'flow.page': '#475569',
};

/** Fallback for connectors added later: their category's colour. */
const BY_CATEGORY: Record<string, string> = {
  Web: P.blue,
  Keys: P.violet,
  Apps: P.emerald,
  Files: P.emerald,
  Terminal: P.teal,
  Dev: P.sky,
  Media: P.fuchsia,
  System: P.amber,
  Clipboard: P.lime,
  Scripts: P.yellow,
  Windows: P.indigo,
  Flow: RAINBOW,
};

/**
 * The automatic colour for an action, or undefined when nothing maps it (then the tile is
 * neutral). `category` is the catalog category, when the caller knows it.
 */
export function autoColor(action: TileAction | undefined, category?: string): string | undefined {
  if (!action) return undefined;
  const { connector } = action;
  const params = (action.params ?? {}) as Record<string, unknown>;
  if (connector === 'web.search') {
    const engine = typeof params.engine === 'string' ? params.engine : 'google';
    return SEARCH_ENGINES[engine] ?? P.blue;
  }
  if (connector === 'media.control' && (params.action === 'next' || params.action === 'previous')) {
    return P.pink;
  }
  if (connector.startsWith('window.')) return P.indigo;
  if (Object.hasOwn(BY_CONNECTOR, connector)) return BY_CONNECTOR[connector];
  if (category && Object.hasOwn(BY_CATEGORY, category)) return BY_CATEGORY[category];
  return undefined;
}

/** The colour a tile is drawn with: its own, else the automatic one, else neutral. */
export function tileColor(tile: Pick<Tile, 'color' | 'action'>): string {
  return tile.color || autoColor(tile.action) || NEUTRAL;
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Relative luminance (0–1) of a hex colour; undefined for other CSS colours. */
function luminance(color: string): number | undefined {
  if (!HEX.test(color)) return undefined;
  let h = color.slice(1);
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Bright colours (yellow, lime, amber…) get dark text; everything else white. */
export function needsDarkText(color: string): boolean {
  const l = luminance(color);
  return l !== undefined && l > 0.4;
}

export interface Surface {
  /** Background (gradient) + glow. */
  style: CSSProperties;
  /** Tailwind classes for the icon/label colour and text shadow. */
  text: string;
  /** The base colour (or `rainbow`). */
  base: string;
}

/**
 * How a tile looks: a soft diagonal gradient from a light to a dark shade of its colour, a
 * glow in the same hue, and white (or, on bright colours, dark) text.
 */
export function tileSurface(tile: Pick<Tile, 'color' | 'action'>): Surface {
  const base = tileColor(tile);
  if (base === RAINBOW) {
    return {
      base,
      style: { backgroundImage: RAINBOW_GRADIENT, boxShadow: '0 6px 20px -6px #a855f799' },
      text: 'text-white [text-shadow:0_1px_3px_rgb(0_0_0/0.55)]',
    };
  }
  const dark = needsDarkText(base);
  return {
    base,
    style: {
      backgroundColor: base,
      backgroundImage: `linear-gradient(135deg, color-mix(in oklab, ${base} 72%, white) 0%, ${base} 45%, color-mix(in oklab, ${base} 70%, black) 100%)`,
      boxShadow:
        base === NEUTRAL
          ? undefined
          : `0 6px 20px -6px color-mix(in oklab, ${base} 70%, transparent)`,
    },
    text: dark
      ? 'text-slate-900 [text-shadow:0_1px_1px_rgb(255_255_255/0.35)]'
      : 'text-white [text-shadow:0_1px_3px_rgb(0_0_0/0.45)]',
  };
}
