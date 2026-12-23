import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Download, RefreshCw, Upload, X } from 'lucide-react';
import type {
  ClientMessage,
  Config,
  DeviceEntry,
  Health,
  HistoryEntry,
  ServerMessage,
  LockerName,
  TerminalName,
} from '@controllerdeck/protocol';
import { Switch } from '../../builder/form/ui';
import { Sheet } from '../../builder/Sheet';
import { useConnection } from '../../net/connection';
import { useConfig } from '../../state/config';
import { useCatalog } from '../../state/catalog';
import { BLUETOOTH_STATE } from '../bluetoothState';
import { isPcBrowser, PC_BROWSER } from '../PairingScreen';
import { configCounts, downloadConfig, parseImport } from './backup';

/** The socket, or a fake in tests. */
export interface ManageLink {
  send(msg: ClientMessage): boolean;
  onMessage(fn: (m: ServerMessage) => void): () => void;
}

const ERRORS: Record<string, string> = {
  unknown_device: 'That device is no longer paired.',
  history_not_found: 'That version is gone (only the last 20 are kept).',
  history_invalid: 'That version can’t be read:',
};

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

function Section(props: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-slate-800 pt-4 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold tracking-wide text-slate-400 uppercase">
          {props.title}
        </h3>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}

function Ok(props: { ok: boolean; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      {props.ok ? (
        <Check aria-label="ok" className="h-4 w-4 shrink-0 text-emerald-400" />
      ) : (
        <X aria-label="not ok" className="h-4 w-4 shrink-0 text-rose-400" />
      )}
      <span>{props.children}</span>
    </li>
  );
}

/** The parts of the PC by what they do on the phone. */
const PART_NAMES: Record<string, string> = {
  apps: 'Apps',
  launcher: 'Links and folders',
  terminal: 'Terminal',
  keys: 'Keyboard',
  pointer: 'Trackpad',
  windows: 'Windows',
  audio: 'Volume',
  media: 'Media',
  brightness: 'Brightness',
  session: 'Lock and screenshot',
  clipboard: 'Clipboard',
  stats: 'CPU and memory',
  bluetooth: 'Bluetooth',
};

/** Why adb sees a phone but can't use it, and what to do. `rules`: the package that is missing. */
function phoneNotReady(state: string, rules?: string): string {
  if (state !== 'no permissions') return `adb: phone ${state} (accept USB debugging on the phone)`;
  return `adb: no permission to use the phone. ${
    rules ? `Install ${rules} on the PC` : 'The PC needs a udev rule for it'
  }, then plug the phone in again.`;
}

function StatusPanel(props: { health: Health | null; onRefresh: () => void }) {
  const h = props.health;
  const phones = h?.adb?.filter((d) => d.state === 'device') ?? [];
  // The extension only means something on GNOME (or when the PC doesn't say).
  const gnome = (h?.platform?.desktop ?? 'gnome') === 'gnome';
  // Its own line already says so.
  const said = (part: string) =>
    (part === 'windows' && gnome) || (!h?.ydotoold && (part === 'keys' || part === 'pointer'));
  const missing = h?.platform?.missing.filter((m) => !said(m.part)) ?? [];
  return (
    <Section
      title="PC status"
      action={
        <button aria-label="Refresh status" className="rounded-lg p-1.5" onClick={props.onRefresh}>
          <RefreshCw className="h-4 w-4" />
        </button>
      }
    >
      {!h ? (
        <p className="text-sm text-slate-500">Asking the PC…</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm" data-testid="health">
          <Ok ok={phones.length > 0}>
            {h.adb === null
              ? 'adb: not watched by the daemon'
              : phones.length === 0
                ? h.adb.length > 0
                  ? phoneNotReady(h.adb[0]!.state, h.platform?.usbRules)
                  : 'adb: no phone connected'
                : `adb: ${phones.map((p) => `${p.model ?? p.serial}${p.reverse ? '' : ' (no tunnel yet)'}`).join(', ')}`}
          </Ok>
          <Ok ok={h.ydotoold}>
            {h.ydotoold
              ? 'ydotoold running'
              : (h.platform?.missing.find((m) => m.part === 'pointer')?.reason ??
                'ydotoold not running')}
          </Ok>
          {gnome && (
            <Ok ok={h.shellExtension}>
              GNOME extension {h.shellExtension ? 'present' : 'not available'}
            </Ok>
          )}
          {missing.map((m) => (
            <Ok key={m.part} ok={false}>
              {PART_NAMES[m.part] ?? m.part}: {m.reason}
            </Ok>
          ))}
        </ul>
      )}
    </Section>
  );
}

const TERMINAL_LABELS: Record<TerminalName, string> = {
  ptyxis: 'Ptyxis',
  'gnome-terminal': 'GNOME Terminal',
  kgx: 'GNOME Console',
  konsole: 'Konsole',
  alacritty: 'Alacritty',
  kitty: 'kitty',
  foot: 'foot',
  ghostty: 'Ghostty',
  xterm: 'xterm',
};

const LOCKER_LABELS: Record<LockerName, string> = { swaylock: 'swaylock', hyprlock: 'hyprlock' };

/** Which program the PC starts (07/02, 07/04). Not shown when there is nothing to choose. */
function ToolPanel<T extends string>(props: {
  title: string;
  label: string;
  /** What it does, after the name of the program: "opens". */
  verb: string;
  labels: Record<T, string>;
  installed: readonly T[];
  chosen?: T;
  /** `undefined` = automatic. Absent while the config can't be changed. */
  onChange?: (tool: T | undefined) => void;
}) {
  const { labels, installed, chosen, onChange } = props;
  const first = installed[0];
  if (!first || (installed.length === 1 && !chosen)) return null;
  return (
    <Section title={props.title}>
      <select
        aria-label={props.label}
        className="w-full rounded-lg bg-slate-800 px-3 py-2 disabled:opacity-40"
        disabled={!onChange}
        value={chosen ?? ''}
        onChange={(e) => onChange?.((e.target.value || undefined) as T | undefined)}
      >
        <option value="">Automatic ({labels[first]})</option>
        {installed.map((t) => (
          <option key={t} value={t}>
            {labels[t]}
          </option>
        ))}
        {chosen && !installed.includes(chosen) && (
          <option value={chosen}>{labels[chosen]} (not installed)</option>
        )}
      </select>
      {chosen && !installed.includes(chosen) && (
        <p className="text-sm text-amber-300">
          {labels[chosen]} is not installed. {labels[first]} {props.verb} instead.
        </p>
      )}
    </Section>
  );
}

/** "Allow Bluetooth connections", and whether the PC's Bluetooth works (06/04). */
function BluetoothPanel(props: {
  on: boolean;
  health: Health | null;
  /** A phone is on Bluetooth now: this one, or another. */
  inUse: 'this' | 'other' | null;
  /** Undefined while the config can't be changed. */
  onChange?: (on: boolean) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const { on, inUse, onChange } = props;
  const state = props.health?.bluetooth && BLUETOOTH_STATE[props.health.bluetooth];
  return (
    <Section
      title="Bluetooth"
      action={
        <Switch
          label="Allow Bluetooth connections"
          checked={on}
          disabled={!onChange}
          onChange={(v) => (!v && inUse ? setConfirming(true) : onChange?.(v))}
        />
      }
    >
      <p
        className={`text-sm ${on && state && !state.ok ? 'text-amber-300' : 'text-slate-400'}`}
        data-testid="bluetooth-state"
      >
        {!on
          ? 'Off. Phones connect by cable only.'
          : `On: ${state ? state.text : 'checking the PC…'}`}
      </p>
      {on && confirming && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex-1 text-sm text-rose-300">
            {inUse === 'this'
              ? 'This phone is connected by Bluetooth. It will disconnect and need the cable.'
              : 'A phone is connected by Bluetooth. It will disconnect and need the cable.'}
          </span>
          <button
            className="rounded-lg bg-rose-700 px-3 py-1.5 text-sm"
            disabled={!onChange}
            onClick={() => {
              setConfirming(false);
              onChange?.(false);
            }}
          >
            Turn off
          </button>
          <button
            className="rounded-lg bg-slate-700 px-3 py-1.5 text-sm"
            onClick={() => setConfirming(false)}
          >
            Cancel
          </button>
        </div>
      )}
    </Section>
  );
}

/**
 * How a connected device is connected. A browser on the PC looks the same to the daemon as a
 * phone on the cable, so it is told apart by the name it gets when pairing.
 */
function via(d: DeviceEntry): string {
  if (!d.connected) return '';
  if (d.bluetooth) return 'By Bluetooth · ';
  return d.name === PC_BROWSER || (d.current && isPcBrowser()) ? '' : 'By cable · ';
}

function DevicesPanel(props: {
  devices: DeviceEntry[] | null;
  onRevoke: (deviceId: string) => void;
  onAnswersOff: (deviceId: string) => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <Section title="Paired devices">
      {!props.devices ? (
        <p className="text-sm text-slate-500">Asking the PC…</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {props.devices.map((d) => (
            <li
              key={d.deviceId}
              data-testid="device"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-slate-800/60 px-3 py-2"
            >
              <span
                aria-label={d.connected ? 'connected' : 'not connected'}
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${d.connected ? 'bg-emerald-400' : 'bg-slate-600'}`}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {d.name}
                  {d.current && <span className="ml-2 text-xs text-sky-300">this device</span>}
                </div>
                <div className="text-xs text-slate-400">
                  {via(d)}Paired {when(d.createdAt)} · last seen {when(d.lastSeen)}
                </div>
                {d.claudeAnswers && (
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-amber-300">
                    May answer Claude
                    <button
                      aria-label={`Stop ${d.name} answering Claude`}
                      className="rounded-lg bg-slate-700 px-3 py-1.5 text-slate-100"
                      onClick={() => props.onAnswersOff(d.deviceId)}
                    >
                      Turn off
                    </button>
                  </div>
                )}
              </div>
              {confirming === d.deviceId ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-rose-300">
                    {d.current ? 'This device will have to pair again.' : 'Disconnect it?'}
                  </span>
                  <button
                    className="rounded-lg bg-rose-700 px-3 py-1.5 text-sm"
                    onClick={() => {
                      setConfirming(null);
                      props.onRevoke(d.deviceId);
                    }}
                  >
                    Revoke
                  </button>
                  <button
                    className="rounded-lg bg-slate-700 px-3 py-1.5 text-sm"
                    onClick={() => setConfirming(null)}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  aria-label={`Revoke ${d.name}`}
                  className="rounded-lg bg-slate-700 px-3 py-1.5 text-sm"
                  onClick={() => setConfirming(d.deviceId)}
                >
                  Revoke…
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** A config about to replace the PC's: profiles / pages / tiles, now → after. */
function ReplacePreview(props: {
  title: string;
  current: Config;
  next: Config;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const a = configCounts(props.current);
  const b = configCounts(props.next);
  const rows: [string, number, number][] = [
    ['Profiles', a.profiles, b.profiles],
    ['Pages', a.pages, b.pages],
    ['Tiles', a.tiles, b.tiles],
  ];
  return (
    <div
      className="flex flex-col gap-3 rounded-xl bg-slate-800/60 p-3"
      data-testid="replace-preview"
    >
      <p className="font-medium">{props.title}</p>
      <table className="text-sm">
        <thead className="text-slate-400">
          <tr>
            <th className="text-left font-normal" />
            <th className="text-right font-normal">Now</th>
            <th className="text-right font-normal">After</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, now, after]) => (
            <tr key={label}>
              <td>{label}</td>
              <td className="text-right tabular-nums">{now}</td>
              <td
                className={`text-right tabular-nums ${after !== now ? 'font-semibold text-amber-300' : ''}`}
              >
                {after}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-slate-400">
        The current config is kept in the history, so you can restore it.
      </p>
      <div className="flex gap-2">
        <button
          className="rounded-xl bg-sky-600 px-4 py-2 font-medium disabled:opacity-40"
          disabled={props.busy}
          onClick={props.onConfirm}
        >
          {props.busy ? 'Saving…' : 'Replace config'}
        </button>
        <button className="rounded-xl bg-slate-700 px-4 py-2" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * Settings → "Devices, backup and status" (03/07): the PC's health, paired devices (revoke),
 * export / import of config.json and the config history (restore). Import and restore show
 * a summary first and go through the normal validated put.
 */
export function ManageSheet(props: {
  link: ManageLink;
  onClose: () => void;
  /** Bluetooth is being turned off here. */
  onBluetoothOff?: () => void;
}) {
  const { link } = props;
  const config = useConfig((s) => (s.stale ? null : s.config));
  const editing = useConfig((s) => s.draft !== null);
  const replace = useConfig((s) => s.replace);
  const quickSave = useConfig((s) => s.quickSave);
  const bluetooth = config?.settings.bluetooth === true;
  const onBluetooth = useConnection((s) => s.active === 'bluetooth');
  const saving = useConfig((s) => s.savingRev !== null);
  const replaceResult = useConfig((s) => s.replaceResult);
  const connectors = useCatalog((s) => s.connectors);
  const byId = useCatalog((s) => s.byId);

  const [health, setHealth] = useState<Health | null>(null);
  const [devices, setDevices] = useState<DeviceEntry[] | null>(null);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [pending, setPending] = useState<{ title: string; config: Config } | null>(null);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const off = link.onMessage((m) => {
      if (m.type === 'health') setHealth(m);
      else if (m.type === 'devices') setDevices(m.devices);
      else if (m.type === 'history') setHistory(m.entries);
      else if (m.type === 'history.version') {
        setError(null);
        setPending({ title: `Restore the version saved as rev ${m.rev}?`, config: m.config });
      } else if (m.type === 'error' && m.code in ERRORS) {
        setError([ERRORS[m.code], m.message].filter(Boolean).join(' '));
      }
    });
    link.send({ type: 'health.get' });
    link.send({ type: 'devices.list' });
    link.send({ type: 'history.list' });
    return off;
  }, [link]);

  // Once more when Bluetooth was switched: the PC needs a moment to know whether it works.
  useEffect(() => {
    const timer = setTimeout(() => {
      link.send({ type: 'health.get' });
      link.send({ type: 'devices.list' });
    }, 1500);
    return () => clearTimeout(timer);
  }, [bluetooth, link]);

  // After a replace (ok or not): the outcome, and a fresh history (it gained a version).
  const result = sent ? replaceResult : null;
  useEffect(() => {
    if (result) link.send({ type: 'history.list' });
  }, [result, link]);
  // Done with the summary once the PC took it.
  const preview = result?.ok ? null : pending;

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setSent(false);
    const r = parseImport(await f.text(), connectors ? byId : null);
    if (!r.ok) {
      setPending(null);
      setError(`${f.name}: ${r.error}`);
      return;
    }
    setError(null);
    setPending({ title: `Import ${f.name}?`, config: r.config });
  };

  const confirm = () => {
    if (!pending) return;
    const ok = replace(pending.config);
    setSent(ok);
    setError(ok ? null : 'Not sent: not connected to the PC, or another save is in progress.');
  };

  const canReplace = !!config && !editing;

  /** Over Bluetooth, turning it off closes this sheet's connection: that is the answer. */
  const setBluetooth = (on: boolean) => {
    if (!config) return;
    const ok = quickSave({ ...config, settings: { ...config.settings, bluetooth: on } });
    setError(ok ? null : 'Not sent: not connected to the PC, or another save is in progress.');
    if (ok) setHealth((h) => h && { ...h, bluetooth: undefined });
    if (ok && !on) props.onBluetoothOff?.();
  };

  const setTool = (tool: Pick<Config['settings'], 'terminal' | 'locker'>) => {
    if (!config) return;
    const ok = quickSave({ ...config, settings: { ...config.settings, ...tool } });
    setError(ok ? null : 'Not sent: not connected to the PC, or another save is in progress.');
  };

  return (
    <Sheet title="Devices, backup and status" onClose={props.onClose} wide>
      <div className="flex flex-col gap-5">
        <StatusPanel health={health} onRefresh={() => link.send({ type: 'health.get' })} />
        <BluetoothPanel
          on={bluetooth}
          health={health}
          inUse={onBluetooth ? 'this' : devices?.some((d) => d.bluetooth) ? 'other' : null}
          onChange={canReplace && !saving ? setBluetooth : undefined}
        />
        <ToolPanel
          title="Terminal"
          label="Terminal to open"
          verb="opens"
          labels={TERMINAL_LABELS}
          installed={health?.platform?.terminals ?? []}
          chosen={config?.settings.terminal}
          onChange={canReplace && !saving ? (terminal) => setTool({ terminal }) : undefined}
        />
        <ToolPanel
          title="Lock command"
          label="Program that locks the screen"
          verb="is used"
          labels={LOCKER_LABELS}
          installed={health?.platform?.lockers ?? []}
          chosen={config?.settings.locker}
          onChange={canReplace && !saving ? (locker) => setTool({ locker }) : undefined}
        />
        <DevicesPanel
          devices={devices}
          onRevoke={(deviceId) => link.send({ type: 'devices.revoke', deviceId })}
          onAnswersOff={(deviceId) => link.send({ type: 'claude.answers.off', deviceId })}
        />
        <Section title="Backup">
          <div className="flex flex-wrap gap-2">
            <button
              className="flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-2 disabled:opacity-40"
              disabled={!config}
              onClick={() => config && downloadConfig(config)}
            >
              <Download className="h-4 w-4" /> Export config.json
            </button>
            <button
              className="flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-2 disabled:opacity-40"
              disabled={!canReplace}
              onClick={() => file.current?.click()}
            >
              <Upload className="h-4 w-4" /> Import…
            </button>
            <input
              ref={file}
              type="file"
              accept="application/json,.json"
              aria-label="Config file to import"
              className="hidden"
              onChange={(e) => {
                void onFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
          {editing && (
            <p className="text-sm text-slate-400">Finish editing (Save or Discard) to import.</p>
          )}
        </Section>
        {error && (
          <p role="alert" className="text-sm text-rose-300">
            {error}
          </p>
        )}
        {result && !result.ok && (
          <p role="alert" className="text-sm text-rose-300">
            Not saved: {result.error}
          </p>
        )}
        {result?.ok && <p className="text-sm text-emerald-300">Config replaced.</p>}
        {preview && config && (
          <ReplacePreview
            title={preview.title}
            current={config}
            next={preview.config}
            busy={saving}
            onConfirm={confirm}
            onCancel={() => setPending(null)}
          />
        )}
        <Section title="History">
          {!history ? (
            <p className="text-sm text-slate-500">Asking the PC…</p>
          ) : history.length === 0 ? (
            <p className="text-sm text-slate-500">No earlier versions yet.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {history.map((h) => (
                <li
                  key={h.rev}
                  data-testid="history-entry"
                  className="flex items-center justify-between gap-2 rounded-xl bg-slate-800/60 px-3 py-2 text-sm"
                >
                  <span>
                    rev {h.rev} <span className="text-slate-400">· {when(h.savedAt)}</span>
                  </span>
                  <button
                    aria-label={`Restore rev ${h.rev}`}
                    className="rounded-lg bg-slate-700 px-3 py-1.5 disabled:opacity-40"
                    disabled={!canReplace}
                    onClick={() => {
                      setSent(false);
                      link.send({ type: 'history.get', rev: h.rev });
                    }}
                  >
                    Restore…
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </Sheet>
  );
}
