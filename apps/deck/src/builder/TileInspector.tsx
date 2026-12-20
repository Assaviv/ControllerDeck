import { useState, type ComponentType, type ReactNode } from 'react';
import { Minus, Plus, Sparkles, Trash2, X } from 'lucide-react';
import type { Page, Tile } from '@controllerdeck/protocol';
import { TileIcon } from '../ui/icons';
import { PALETTE, RAINBOW, autoColor, tileSurface } from '../ui/colors';
import { ActionSection } from './ActionSection';
import { IconPicker } from './IconPicker';
import { TILE_TYPES } from './AddTileSheet';
import { inputCls } from './form/ui';
import { fits, resizeTile } from './layout';

/**
 * Editors for tile types other than the plain button, by `tile.type`. The add-on registry
 * (05/01) fills this; the inspector shows the matching editor above the Action section.
 */
export const TYPE_EDITORS: Record<
  string,
  ComponentType<{ tile: Tile; onChange: (patch: Partial<Tile>) => void }>
> = {};

function Section(props: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t border-slate-800 pt-4">
      <h3 className="text-sm font-semibold tracking-wide text-slate-400 uppercase">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}

/** How the tile will look on the deck, at its w×h shape. */
function Preview({ tile }: { tile: Tile }) {
  const surface = tileSurface(tile);
  const { w, h } = tile.pos;
  const scale = 88 / Math.max(w, h);
  return (
    <div className="flex h-28 items-center justify-center land:h-20">
      <div
        data-testid="tile-preview"
        data-color={surface.base}
        className={`flex flex-col items-center justify-center gap-1 overflow-hidden rounded-3xl ${surface.text} ${
          tile.action ? '' : 'opacity-60'
        }`}
        style={{ ...surface.style, width: w * scale + 8, height: h * scale + 8 }}
      >
        <TileIcon name={tile.icon} className="h-8 w-8" />
        {tile.label && (
          <span className="max-w-full truncate px-1 text-xs font-semibold">{tile.label}</span>
        )}
      </div>
    </div>
  );
}

function ColorChoice(props: { tile: Tile; onChange: (color: string | undefined) => void }) {
  const { tile } = props;
  const auto = autoColor(tile.action);
  const autoStyle = tileSurface({ action: tile.action }).style;
  const swatch = (on: boolean) =>
    `h-12 w-12 rounded-full ${on ? 'ring-4 ring-white ring-offset-2 ring-offset-slate-900' : ''}`;
  const custom =
    tile.color && tile.color !== RAINBOW && !Object.values(PALETTE).includes(tile.color as never);
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        aria-pressed={!tile.color}
        onClick={() => props.onChange(undefined)}
        className={`flex min-h-12 items-center gap-3 rounded-xl px-3 ${
          !tile.color ? 'bg-sky-900/60 ring-2 ring-sky-400' : 'bg-slate-800'
        }`}
      >
        <span className="h-8 w-8 rounded-full" style={autoStyle} />
        <Sparkles className="h-4 w-4" />
        <span className="flex-1 text-left">Automatic (by action)</span>
        {!auto && <span className="text-xs text-slate-400">pick an action first</span>}
      </button>
      <div className="flex flex-wrap gap-3">
        {Object.entries(PALETTE).map(([name, c]) => (
          <button
            key={name}
            type="button"
            aria-label={`Colour ${name}`}
            aria-pressed={tile.color === c}
            onClick={() => props.onChange(c)}
            className={swatch(tile.color === c)}
            style={tileSurface({ color: c }).style}
          />
        ))}
        <button
          type="button"
          aria-label="Colour rainbow"
          aria-pressed={tile.color === RAINBOW}
          onClick={() => props.onChange(RAINBOW)}
          className={swatch(tile.color === RAINBOW)}
          style={tileSurface({ color: RAINBOW }).style}
        />
        <label
          className={`relative flex items-center justify-center overflow-hidden bg-slate-800 text-xs ${swatch(!!custom)}`}
          style={custom ? { backgroundColor: tile.color } : undefined}
        >
          {!custom && 'Other'}
          <input
            type="color"
            aria-label="Custom colour"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            value={custom ? tile.color : '#3b82f6'}
            onChange={(e) => props.onChange(e.target.value)}
          />
        </label>
      </div>
    </div>
  );
}

function Stepper(props: {
  label: string;
  value: number;
  canDown: boolean;
  canUp: boolean;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-16">{props.label}</span>
      <button
        type="button"
        aria-label={`Smaller ${props.label.toLowerCase()}`}
        disabled={!props.canDown}
        onClick={() => props.onChange(props.value - 1)}
        className="rounded-xl bg-slate-800 p-3 disabled:opacity-30"
      >
        <Minus className="h-5 w-5" />
      </button>
      <span
        className="w-8 text-center text-lg font-semibold"
        data-testid={`size-${props.label.toLowerCase()}`}
      >
        {props.value}
      </span>
      <button
        type="button"
        aria-label={`Bigger ${props.label.toLowerCase()}`}
        disabled={!props.canUp}
        onClick={() => props.onChange(props.value + 1)}
        className="rounded-xl bg-slate-800 p-3 disabled:opacity-30"
      >
        <Plus className="h-5 w-5" />
      </button>
    </div>
  );
}

/**
 * Settings of one tile in edit mode: look (label, icon, colour, size), type and action.
 * A bottom sheet on the phone, a panel on the right at ≥1024px. Every change is applied to
 * the draft at once (`onPage`); Save/Discard stay in the edit bar.
 */
export function TileInspector(props: {
  tile: Tile;
  page: Page;
  onPage: (page: Page) => void;
  onDelete: () => void;
  onClose: () => void;
  serverError?: string;
}) {
  const { tile, page } = props;
  const [iconOpen, setIconOpen] = useState(false);
  const patch = (p: Partial<Tile>) =>
    props.onPage({
      ...page,
      tiles: page.tiles.map((t) => (t.id === tile.id ? { ...t, ...p } : t)),
    });

  const { x, y, w, h } = tile.pos;
  const canSize = (nw: number, nh: number) =>
    nw >= 1 && nh >= 1 && fits(page, { x, y, w: nw, h: nh }, tile.id);
  const resize = (nw: number, nh: number) => {
    const next = resizeTile(page, tile.id, nw, nh);
    if (next) props.onPage(next);
  };
  const blockedW = !canSize(w + 1, h) && x + w < page.grid.cols;
  const blockedH = !canSize(w, h + 1) && y + h < page.grid.rows;
  const TypeEditor = TYPE_EDITORS[tile.type];
  const typeName = TILE_TYPES.find((t) => t.type === tile.type)?.name ?? tile.type;

  return (
    <div
      className="fixed inset-0 z-30 flex items-end bg-black/50 land:static land:z-auto land:block land:h-full land:bg-transparent lg:static lg:z-auto lg:block lg:h-full lg:bg-transparent"
      onClick={props.onClose}
    >
      <aside
        role="dialog"
        aria-label="Edit button"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90dvh] w-full flex-col rounded-t-2xl bg-slate-900 land:h-full land:max-h-none land:w-[min(52vw,440px)] land:rounded-none land:border-l land:border-slate-800 lg:h-full lg:max-h-none lg:w-[420px] lg:rounded-none lg:border-l lg:border-slate-800"
      >
        <header className="flex items-center gap-2 px-5 pt-4 pb-2 land:px-3 land:pt-2 land:pb-1">
          <h2 className="flex-1 text-lg font-semibold">Edit button</h2>
          <button
            type="button"
            aria-label="Delete button"
            className="hidden rounded-xl bg-rose-700 p-2 land:block"
            onClick={props.onDelete}
          >
            <Trash2 className="h-5 w-5" />
          </button>
          <button
            type="button"
            aria-label="Close"
            className="rounded-xl p-2"
            onClick={props.onClose}
          >
            <X className="h-6 w-6" />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 pb-4 land:px-3">
          <Preview tile={tile} />

          <Section title="What does it do?">
            <ActionSection tile={tile} onChange={patch} serverError={props.serverError} />
          </Section>

          <Section title="Look">
            <label className="flex flex-col gap-2">
              <span className="font-medium">Label</span>
              <input
                className={inputCls}
                maxLength={64}
                value={tile.label ?? ''}
                placeholder="Text on the button"
                onChange={(e) => patch({ label: e.target.value || undefined })}
              />
            </label>
            <div className="flex flex-col gap-2">
              <span className="font-medium">Icon</span>
              <button
                type="button"
                aria-expanded={iconOpen}
                className="flex min-h-12 items-center gap-3 rounded-xl bg-slate-800 px-3"
                onClick={() => setIconOpen((o) => !o)}
              >
                <span className="flex h-9 w-9 items-center justify-center">
                  <TileIcon name={tile.icon} className="h-7 w-7" />
                </span>
                <span className="flex-1 text-left">
                  {tile.icon ? 'Change icon' : 'Choose an icon'}
                </span>
              </button>
              {iconOpen && <IconPicker value={tile.icon} onChange={(icon) => patch({ icon })} />}
            </div>
            <div className="flex flex-col gap-2">
              <span className="font-medium">Colour</span>
              <ColorChoice tile={tile} onChange={(color) => patch({ color })} />
            </div>
          </Section>

          <Section title="Size">
            <Stepper
              label="Width"
              value={w}
              canDown={w > 1}
              canUp={canSize(w + 1, h)}
              onChange={(v) => resize(v, h)}
            />
            <Stepper
              label="Height"
              value={h}
              canDown={h > 1}
              canUp={canSize(w, h + 1)}
              onChange={(v) => resize(w, v)}
            />
            {(blockedW || blockedH) && (
              <p className="text-sm text-slate-400">
                Another button is in the way. Move it (or this one) to make room.
              </p>
            )}
          </Section>

          <Section title="Type">
            <p className="text-slate-300">
              {typeName}{' '}
              <span className="text-sm text-slate-500">(more types come with add-ons)</span>
            </p>
            {TypeEditor && <TypeEditor tile={tile} onChange={patch} />}
          </Section>
        </div>
        <footer className="flex gap-2 border-t border-slate-800 px-5 pt-3 pb-5 land:hidden">
          <button
            type="button"
            className="flex items-center gap-2 rounded-xl bg-rose-700 px-4 py-3 font-medium"
            onClick={props.onDelete}
          >
            <Trash2 className="h-5 w-5" /> Delete
          </button>
          <span className="flex-1" />
          <button
            type="button"
            className="rounded-xl bg-sky-600 px-6 py-3 font-medium"
            onClick={props.onClose}
          >
            Done
          </button>
        </footer>
      </aside>
    </div>
  );
}
