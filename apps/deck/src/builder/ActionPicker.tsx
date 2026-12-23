import { useState } from 'react';
import {
  AppWindow,
  Clipboard,
  Code,
  FileTerminal,
  Folder,
  Globe,
  Keyboard,
  Layers,
  ListOrdered,
  Music,
  Search,
  Settings,
  Terminal,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { CatalogEntry } from '@controllerdeck/protocol';
import { useCatalog } from '../state/catalog';
import { TileIcon } from '../ui/icons';
import { tileSurface } from '../ui/colors';
import { inputCls } from './form/ui';

/** Category order and icons; categories not listed follow, alphabetically. */
const CATEGORIES: [string, LucideIcon, string][] = [
  ['Keys', Keyboard, 'Press keys and shortcuts'],
  ['Apps', AppWindow, 'Open apps'],
  ['Files', Folder, 'Open folders'],
  ['Terminal', Terminal, 'Terminals'],
  ['Web', Globe, 'Websites and searches'],
  ['Media', Music, 'Music, video and sound'],
  ['System', Settings, 'Lock, screenshot, brightness…'],
  ['Clipboard', Clipboard, 'Copy and paste'],
  ['Dev', Code, 'Coding tools'],
  ['Scripts', FileTerminal, 'Your own scripts'],
  ['Flow', ListOrdered, 'Several actions in a row'],
  ['Windows', Layers, 'Windows and workspaces'],
];

function ConnectorCard(props: { entry: CatalogEntry; onPick: () => void }) {
  const { entry } = props;
  const surface = tileSurface({ action: { connector: entry.id, params: {} } });
  return (
    <button
      type="button"
      onClick={props.onPick}
      disabled={!!entry.unavailable}
      className="flex min-h-16 w-full items-center gap-3 rounded-xl bg-slate-800 p-3 text-left enabled:hover:bg-slate-700 disabled:bg-slate-800/50"
    >
      <span
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${surface.text} ${entry.unavailable ? 'opacity-40 saturate-50' : ''}`}
        style={surface.style}
      >
        <TileIcon name={entry.icon} className="h-6 w-6" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block font-medium ${entry.unavailable ? 'text-slate-400' : ''}`}>
          {entry.title}
        </span>
        <span className="block text-sm text-slate-400">{entry.description}</span>
        {entry.unavailable && (
          <span className="block text-sm text-amber-300">Not available: {entry.unavailable}</span>
        )}
      </span>
    </button>
  );
}

/**
 * Choose what a tile (or a sequence step) does: the connector catalog grouped by category,
 * with search over titles and descriptions.
 */
export function ActionPicker(props: {
  onPick: (entry: CatalogEntry) => void;
  onCancel?: () => void;
  /** Connector ids to leave out (e.g. a sequence inside a sequence). */
  exclude?: readonly string[];
}) {
  const connectors = useCatalog((s) => s.connectors);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  if (!connectors) return <p className="text-slate-400">Loading actions from the PC…</p>;
  // What the PC can't do now comes last in its category, and in what was found.
  const list = connectors
    .filter((c) => !props.exclude?.includes(c.id))
    .sort((a, b) => Number(!!a.unavailable) - Number(!!b.unavailable));
  const q = query.trim().toLowerCase();

  const found = q
    ? list.filter((c) =>
        [c.title, c.description, c.category, c.id].some((s) => s.toLowerCase().includes(q)),
      )
    : [];
  const known = CATEGORIES.map((c) => c[0]);
  const others = [...new Set(list.map((c) => c.category))]
    .filter((c) => !known.includes(c))
    .sort()
    .map((c): [string, LucideIcon, string] => [c, Zap, '']);
  const groups = [...CATEGORIES, ...others]
    .map(([name, icon, hint]) => ({
      name,
      icon,
      hint,
      items: list.filter((c) => c.category === name),
    }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="flex flex-col gap-3" data-testid="action-picker">
      <div className="relative">
        <Search className="pointer-events-none absolute top-3.5 left-3 h-5 w-5 text-slate-500" />
        <input
          className={`${inputCls} pl-10`}
          placeholder="Search actions (e.g. volume, terminal)"
          aria-label="Search actions"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {q ? (
        <div className="flex flex-col gap-2">
          {found.length === 0 && <p className="text-slate-400">No action matches “{query}”.</p>}
          {found.map((c) => (
            <ConnectorCard key={c.id} entry={c} onPick={() => props.onPick(c)} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {groups.map((g) => {
            const Icon = g.icon;
            const expanded = open === g.name;
            return (
              <div key={g.name} className="rounded-xl bg-slate-800/50">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : g.name)}
                  className="flex min-h-14 w-full items-center gap-3 px-3 text-left"
                >
                  <Icon className="h-6 w-6 shrink-0 text-sky-300" />
                  <span className="flex-1">
                    <span className="block font-semibold">{g.name}</span>
                    {g.hint && <span className="block text-sm text-slate-400">{g.hint}</span>}
                  </span>
                  <span className="text-sm text-slate-500">{g.items.length}</span>
                </button>
                {expanded && (
                  <div className="flex flex-col gap-2 p-2 pt-0">
                    {g.items.map((c) => (
                      <ConnectorCard key={c.id} entry={c} onPick={() => props.onPick(c)} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {props.onCancel && (
        <button type="button" className="rounded-xl bg-slate-800 py-3" onClick={props.onCancel}>
          Cancel
        </button>
      )}
    </div>
  );
}
