import { createElement } from 'react';
import { Volume1, Volume2, Maximize2, type LucideIcon } from 'lucide-react';
import { ICONS } from './iconset';

// Names older configs and catalog entries use that are not in the picker list.
const ALIASES: Record<string, LucideIcon> = {
  'volume-2': Volume2,
  'volume-down': Volume1,
  'maximize-2': Maximize2,
};

/** Icon names offered by the icon picker, in picker order. */
export const ICON_NAMES: readonly string[] = Object.keys(ICONS);

/** A lucide-style name (`arrow-left`); anything else in `tile.icon` is shown as text (emoji). */
const ICON_NAME = /^[a-z][a-z0-9-]*$/;

export function iconFor(name: string | undefined): LucideIcon | undefined {
  if (!name) return undefined;
  return Object.hasOwn(ICONS, name)
    ? ICONS[name]
    : Object.hasOwn(ALIASES, name)
      ? ALIASES[name]
      : undefined;
}

/** True when `name` is drawn as an emoji/text rather than a lucide icon. */
export const isEmojiIcon = (name: string | undefined) => !!name && !ICON_NAME.test(name);

/**
 * Draws a tile's icon: a lucide icon by name, or the emoji itself. Unknown names draw
 * nothing (an old config with a name we no longer ship still renders its label).
 */
export function TileIcon(props: { name: string | undefined; className?: string }) {
  const { name, className = 'h-10 w-10' } = props;
  if (!name) return null;
  if (isEmojiIcon(name)) {
    return (
      <span aria-hidden className="text-4xl leading-none">
        {name}
      </span>
    );
  }
  const icon = iconFor(name);
  return icon ? createElement(icon, { className, 'aria-hidden': true }) : null;
}
