import { useEffect, useState } from 'react';
import { Check, RefreshCw, Search } from 'lucide-react';
import type { OptionItem } from '@controllerdeck/protocol';
import { catalogStore } from '../../state/catalog';
import { inputCls } from './ui';

type Load =
  | { status: 'loading' }
  | { status: 'ready'; items: OptionItem[] }
  | { status: 'error'; message: string };

const ERRORS: Record<string, string> = {
  rate_limited: 'Too many requests. Wait a second and tap Refresh.',
  options_failed: 'The PC could not make the list.',
  unknown_field: 'This list is not available.',
};

function emptyText(connector: string, widget: string | undefined): string {
  if (widget === 'script-picker') {
    return 'No scripts found in ~/.config/controllerdeck/scripts. Put an executable script there on the PC, then tap Refresh.';
  }
  if (connector.startsWith('window.')) {
    return 'No open windows found. Open the app on the PC, then tap Refresh.';
  }
  if (connector.startsWith('media.')) {
    return 'No media players are running. Start one (e.g. Spotify or a video in the browser), then tap Refresh.';
  }
  return 'Nothing found.';
}

/** Only URLs can be drawn in the browser; theme icon names get a letter badge instead. */
const drawable = (icon: string | undefined) => !!icon && /^(https?:|data:image\/)/.test(icon);

/**
 * A picker whose choices come from the PC (`catalog.options`): apps, scripts, open windows,
 * media players. Searchable when the list is long, with loading, empty and error states.
 */
export function OptionsField(props: {
  connector: string;
  field: string;
  widget?: string;
  value: string;
  required: boolean;
  onChange: (v: string | undefined) => void;
}) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let live = true;
    catalogStore()
      .getState()
      .options(props.connector, props.field)
      .then(
        (r) => {
          if (!live) return;
          if (r.error) setLoad({ status: 'error', message: ERRORS[r.error] ?? r.error });
          else setLoad({ status: 'ready', items: r.items });
        },
        (e: Error) => live && setLoad({ status: 'error', message: e.message }),
      );
    return () => {
      live = false;
    };
  }, [props.connector, props.field, reload]);

  const refresh = () => {
    setLoad({ status: 'loading' });
    setReload((n) => n + 1);
  };

  const items = load.status === 'ready' ? load.items : [];
  const q = query.trim().toLowerCase();
  const shown = q
    ? items.filter((i) => i.label.toLowerCase().includes(q) || i.value.toLowerCase().includes(q))
    : items;
  const selected = items.find((i) => i.value === props.value);

  return (
    <div className="flex flex-col gap-2">
      {props.value && (
        <div className="flex items-center gap-2 rounded-xl bg-sky-900/40 px-4 py-3 text-sm">
          <Check className="h-4 w-4 shrink-0 text-sky-300" />
          <span className="min-w-0 flex-1 truncate">
            Selected: <b>{selected?.label ?? props.value}</b>
          </span>
          {!props.required && (
            <button
              type="button"
              className="text-sky-300 underline"
              onClick={() => props.onChange(undefined)}
            >
              Clear
            </button>
          )}
        </div>
      )}
      <div className="flex items-center gap-2">
        {items.length > 8 ? (
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-3.5 left-3 h-5 w-5 text-slate-500" />
            <input
              className={`${inputCls} pl-10`}
              placeholder="Search…"
              aria-label="Search the list"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        ) : (
          <span className="flex-1" />
        )}
        <button
          type="button"
          aria-label="Refresh the list"
          className="rounded-xl bg-slate-800 p-3"
          onClick={refresh}
        >
          <RefreshCw className={`h-5 w-5 ${load.status === 'loading' ? 'animate-spin' : ''}`} />
        </button>
      </div>
      {load.status === 'loading' && <p className="text-sm text-slate-400">Loading from the PC…</p>}
      {load.status === 'error' && (
        <p role="alert" className="text-sm text-rose-300">
          {load.message}
        </p>
      )}
      {load.status === 'ready' && items.length === 0 && (
        <p className="rounded-xl bg-slate-800/60 p-3 text-sm text-slate-300">
          {emptyText(props.connector, props.widget)}
        </p>
      )}
      {shown.length > 0 && (
        <ul
          className="flex max-h-72 flex-col gap-1 overflow-y-auto rounded-xl bg-slate-950/40 p-1"
          role="listbox"
        >
          {shown.map((item) => {
            const on = item.value === props.value;
            return (
              <li key={item.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={on}
                  onClick={() => props.onChange(item.value)}
                  className={`flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left ${
                    on ? 'bg-sky-600 text-white' : 'hover:bg-slate-800'
                  }`}
                >
                  {drawable(item.icon) ? (
                    <img src={item.icon} alt="" className="h-8 w-8 shrink-0 rounded" />
                  ) : (
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-700 font-bold">
                      {item.label.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {q && shown.length === 0 && items.length > 0 && (
        <p className="text-sm text-slate-400">No match for “{query}”.</p>
      )}
    </div>
  );
}
