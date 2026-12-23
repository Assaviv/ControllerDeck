import { useState } from 'react';
import { FlaskConical, Replace, X } from 'lucide-react';
import type { CatalogEntry, Tile, TileAction } from '@controllerdeck/protocol';
import { socket } from '../net/socket';
import { invokeTimeoutMs } from '../net/timeouts';
import * as haptics from '../device/haptics';
import { useCatalog, useUnavailable } from '../state/catalog';
import { outputStore } from '../state/output';
import { isNeutral } from '../state/prompt';
import { TileIcon } from '../ui/icons';
import { ActionPicker } from './ActionPicker';
import { SchemaForm } from './form/SchemaForm';
import { defaultsFor, validateParams } from './validate';

type TestState =
  { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok' } | { kind: 'err'; message: string };

const TEST_CLS: Record<TestState['kind'], string> = {
  idle: 'bg-emerald-700',
  busy: 'bg-slate-600 animate-pulse',
  ok: 'bg-emerald-500 deck-flash-ok',
  err: 'bg-rose-600 deck-flash-err',
};

/** Runs the action as it is in the form (not the saved tile) on the PC. */
function TestButton(props: { action: TileAction; disabled: boolean; title: string }) {
  const [state, setState] = useState<TestState>({ kind: 'idle' });
  const run = async () => {
    haptics.tap();
    setState({ kind: 'busy' });
    let next: TestState;
    try {
      const r = await socket.invoke(
        props.action.connector,
        props.action.params ?? {},
        invokeTimeoutMs(props.action),
      );
      if (isNeutral(r)) return setState({ kind: 'idle' });
      if (r.ok && r.output) outputStore.getState().show(r.output, props.title);
      next = r.ok ? { kind: 'ok' } : { kind: 'err', message: r.error ?? 'failed' };
    } catch (e) {
      next = { kind: 'err', message: e instanceof Error ? e.message : 'failed' };
    }
    if (next.kind === 'err') haptics.error();
    setState(next);
    if (next.kind === 'ok') window.setTimeout(() => setState({ kind: 'idle' }), 900);
  };
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        disabled={props.disabled || state.kind === 'busy'}
        onClick={run}
        className={`flex min-h-12 items-center justify-center gap-2 rounded-xl font-medium disabled:opacity-40 ${TEST_CLS[state.kind]}`}
      >
        <FlaskConical className="h-5 w-5" />
        {state.kind === 'busy'
          ? 'Running on the PC…'
          : state.kind === 'ok'
            ? 'It worked!'
            : 'Test on the PC'}
      </button>
      {state.kind === 'err' && (
        <p role="alert" className="text-sm text-rose-300">
          Test failed: {state.message}
        </p>
      )}
      {props.disabled && <p className="text-sm text-slate-400">Fix the fields above to test.</p>}
    </div>
  );
}

/**
 * "What does it do?": pick a connector from the catalog, fill its form, test it. Every
 * change goes straight into the tile (the draft); Save in the edit bar stores it on the PC.
 */
export function ActionSection(props: {
  tile: Tile;
  onChange: (patch: Partial<Tile>) => void;
  /** The daemon's `config.invalid` message for this tile, if any. */
  serverError?: string;
}) {
  const { tile } = props;
  const byId = useCatalog((s) => s.byId);
  const loaded = useCatalog((s) => s.connectors !== null);
  const [picking, setPicking] = useState(false);
  const entry = tile.action ? byId(tile.action.connector) : undefined;
  const unavailable = useUnavailable(tile.action);

  const pick = (e: CatalogEntry) => {
    const patch: Partial<Tile> = { action: { connector: e.id, params: defaultsFor(e) } };
    // A new tile takes the action's name and icon (the user can still change them).
    if (!tile.label || tile.label === 'New') patch.label = e.title;
    if (!tile.icon) patch.icon = e.icon;
    props.onChange(patch);
    setPicking(false);
  };

  if (picking) {
    return <ActionPicker onPick={pick} onCancel={() => setPicking(false)} />;
  }
  if (!tile.action) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-slate-400">
          This button does nothing yet (it shows greyed out on the deck).
        </p>
        <button
          type="button"
          className="min-h-14 rounded-xl bg-sky-600 text-lg font-semibold"
          onClick={() => setPicking(true)}
        >
          Choose an action
        </button>
      </div>
    );
  }
  if (!entry) {
    return (
      <div className="flex flex-col gap-2">
        <p role="alert" className="text-sm text-rose-300">
          {loaded
            ? `The action “${tile.action.connector}” is not available on the PC.`
            : 'Loading actions from the PC…'}
        </p>
        <button
          type="button"
          className="rounded-xl bg-slate-800 py-3"
          onClick={() => setPicking(true)}
        >
          Choose another action
        </button>
      </div>
    );
  }

  const params = tile.action.params ?? {};
  const errors = validateParams(entry, params, byId);
  const invalid = Object.keys(errors).length > 0;
  const setParams = (next: Record<string, unknown>) =>
    props.onChange({ action: { connector: entry.id, params: next } });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3 rounded-xl bg-slate-800 p-3">
        <TileIcon name={entry.icon} className="h-7 w-7 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{entry.title}</div>
          <div className="text-sm text-slate-400">{entry.description}</div>
        </div>
      </div>
      {unavailable && (
        <p
          data-testid="unavailable"
          className="rounded-xl bg-amber-950/60 p-3 text-sm text-amber-200"
        >
          The PC can’t do this now: {unavailable}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-slate-800"
          onClick={() => setPicking(true)}
        >
          <Replace className="h-5 w-5" /> Change action
        </button>
        <button
          type="button"
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-slate-800"
          onClick={() => props.onChange({ action: undefined })}
        >
          <X className="h-5 w-5" /> Remove action
        </button>
      </div>
      {props.serverError && (
        <p role="alert" className="rounded-xl bg-rose-950/60 p-3 text-sm text-rose-200">
          The PC refused this button: {props.serverError}
        </p>
      )}
      <SchemaForm entry={entry} value={params} onChange={setParams} errors={errors} />
      <TestButton action={tile.action} disabled={invalid} title={tile.label || entry.title} />
    </div>
  );
}
