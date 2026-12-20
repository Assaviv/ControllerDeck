import { useEffect, useState } from 'react';
import { ArrowUp, ChevronRight, Folder, FolderOpen, House } from 'lucide-react';
import type { OptionItem } from '@controllerdeck/protocol';
import { catalogStore } from '../../state/catalog';
import { inputCls } from './ui';

type Load =
  | { status: 'loading' }
  | { status: 'ready'; items: OptionItem[] }
  | { status: 'error'; message: string };

/** `~/a/b` → `~/a`; `~` stays `~`. */
const parentOf = (p: string) =>
  p === '~' || !p.includes('/') ? '~' : p.slice(0, p.lastIndexOf('/'));

/**
 * Folder browser on the PC, limited to the home folder (`catalog.options{path}`; the daemon
 * checks every path). Tap a folder to open it, "Use this folder" to pick it.
 */
function FolderBrowser(props: {
  connector: string;
  field: string;
  start: string;
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const [path, setPath] = useState(props.start);
  const [load, setLoad] = useState<Load>({ status: 'loading' });

  useEffect(() => {
    let live = true;
    catalogStore()
      .getState()
      .options(props.connector, props.field, path)
      .then(
        (r) => {
          if (!live) return;
          if (!r.error) return setLoad({ status: 'ready', items: r.items });
          // A typed path that does not exist: start over from home.
          if (path !== '~') return setPath('~');
          setLoad({ status: 'error', message: r.error });
        },
        (e: Error) => live && setLoad({ status: 'error', message: e.message }),
      );
    return () => {
      live = false;
    };
  }, [props.connector, props.field, path]);

  const go = (p: string) => {
    setLoad({ status: 'loading' });
    setPath(p);
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-slate-700 bg-slate-950/50 p-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Home folder"
          className="rounded-lg bg-slate-800 p-3"
          onClick={() => go('~')}
        >
          <House className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-label="Up one folder"
          disabled={path === '~'}
          className="rounded-lg bg-slate-800 p-3 disabled:opacity-40"
          onClick={() => go(parentOf(path))}
        >
          <ArrowUp className="h-5 w-5" />
        </button>
        <span className="min-w-0 flex-1 truncate font-mono text-sm" data-testid="folder-path">
          {path}
        </span>
      </div>
      {load.status === 'loading' && <p className="p-2 text-sm text-slate-400">Loading…</p>}
      {load.status === 'error' && (
        <p role="alert" className="p-2 text-sm text-rose-300">
          {load.message}
        </p>
      )}
      {load.status === 'ready' && (
        <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
          {load.items.length === 0 && (
            <li className="p-2 text-sm text-slate-400">No folders inside.</li>
          )}
          {load.items.map((it) => (
            <li key={it.value}>
              <button
                type="button"
                onClick={() => go(it.value)}
                className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left hover:bg-slate-800"
              >
                <Folder className="h-5 w-5 shrink-0 text-sky-300" />
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                <ChevronRight className="h-4 w-4 text-slate-500" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className="flex-1 rounded-xl bg-slate-800 py-3"
          onClick={props.onClose}
        >
          Cancel
        </button>
        <button
          type="button"
          className="flex-[2] rounded-xl bg-sky-600 py-3 font-medium"
          onClick={() => props.onPick(path)}
        >
          Use this folder
        </button>
      </div>
    </div>
  );
}

/** A folder under the home folder: type `~/…`, or browse the PC's folders. */
export function FolderField(props: {
  id: string;
  connector: string;
  field: string;
  value: string;
  invalid: boolean;
  required: boolean;
  onChange: (v: string | undefined) => void;
}) {
  const [browsing, setBrowsing] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <input
          id={props.id}
          className={`${inputCls} font-mono`}
          aria-invalid={props.invalid}
          autoCapitalize="off"
          placeholder="~/Projects/my-app"
          value={props.value}
          onChange={(e) =>
            props.onChange(e.target.value === '' && !props.required ? undefined : e.target.value)
          }
        />
        <button
          type="button"
          className="flex shrink-0 items-center gap-2 rounded-xl bg-slate-800 px-4"
          onClick={() => setBrowsing((b) => !b)}
        >
          <FolderOpen className="h-5 w-5" /> Browse
        </button>
      </div>
      {browsing && (
        <FolderBrowser
          connector={props.connector}
          field={props.field}
          start={props.value.startsWith('~') ? props.value : '~'}
          onPick={(p) => {
            props.onChange(p);
            setBrowsing(false);
          }}
          onClose={() => setBrowsing(false)}
        />
      )}
      {!browsing && (
        <p className="text-sm text-slate-400">
          Must be inside your home folder. <span className="font-mono">~</span> means your home
          folder.
        </p>
      )}
    </div>
  );
}
