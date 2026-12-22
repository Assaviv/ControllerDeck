import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CirclePause, CirclePlay, CircleStop, GitBranch } from 'lucide-react';
import {
  STATUS_SOURCES,
  StatusProps,
  stateKeyOf,
  type ClaudeState,
  type ClaudeValue,
  type CpuValue,
  type GitValue,
  type MemValue,
  type NowPlayingValue,
  type StatusFormat,
  type StatusSource,
  type Tile,
  type VolumeValue,
} from '@controllerdeck/protocol';
import { tileSurface } from '../../ui/colors';
import { shortAppName, useFocus } from '../../state/focus';
import { useStateKey } from '../../state/status';
import * as announce from '../../device/announce';
import * as haptics from '../../device/haptics';
import * as sound from '../../device/sound';
import { useTilePress } from '../usePress';
import { isEditing } from '../../state/config';
import { claudePopupStore } from '../../state/claudePopup';
import { askingSession } from '../../ui/ClaudePopup';
import type { TilePreviewProps, TileRenderProps } from '../define';

// The status tile's face: one look per source and format. Every line truncates, so the
// tile never overflows whatever size the play grid gives it. `undefined` value = no data
// (not subscribed yet, PC offline); media `null` = no player running.

/** Shown in place of a value the deck doesn't have. */
export const NO_DATA = '—';

/** Formats that make sense for each source (the rest show as text). */
export const FORMATS_FOR: Record<StatusSource, readonly StatusFormat[]> = {
  clock: ['text'],
  'sys.cpu': ['text', 'big-number', 'bar'],
  'sys.mem': ['text', 'big-number', 'bar'],
  'media.nowPlaying': ['text'],
  volume: ['text', 'big-number', 'bar'],
  git: ['text'],
  'window.active': ['text'],
  claude: ['text'],
};

/**
 * The tile's props, or a best-effort stand-in while they are invalid (a git tile whose
 * folder is still being typed): `valid` false means "don't ask the PC for anything".
 */
export function readProps(tile: Pick<Tile, 'props'>): { props: StatusProps; valid: boolean } {
  const r = StatusProps.safeParse(tile.props);
  if (r.success) return { props: r.data, valid: true };
  const raw = tile.props.source;
  const source = STATUS_SOURCES.find((s) => s === raw) ?? 'clock';
  return { props: { source, format: 'text' }, valid: false };
}

const pad2 = (n: number) => String(n).padStart(2, '0');
export const hhmm = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/** The current time, re-rendering on each new minute (not every second). */
function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    const arm = () => {
      const d = new Date();
      const wait = 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds());
      timer = window.setTimeout(() => {
        setNow(new Date());
        arm();
      }, wait + 20);
    };
    arm();
    return () => window.clearTimeout(timer);
  }, []);
  return now;
}

const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);
const pct = (n: number) => `${Math.round(n)}%`;
const basename = (dir: string) => dir.split('/').filter(Boolean).pop() ?? dir;

function Line(props: { className?: string; wrap?: boolean; children: ReactNode }) {
  return (
    <span
      className={`max-w-full leading-tight ${props.wrap ? 'line-clamp-2 px-1 text-center' : 'block truncate px-1.5'} ${props.className ?? ''}`}
    >
      {props.children}
    </span>
  );
}
/** The big value: shrinks with the tile (`@container` in StatusBody), so 1×1 still shows it whole. */
const Big = (props: { children: string }) => (
  <span
    data-testid="big-value"
    className="block max-w-full truncate text-[clamp(1rem,26cqw,1.875rem)] leading-tight font-bold tabular-nums"
  >
    {props.children}
  </span>
);
const Caption = (props: { children: ReactNode }) => (
  <Line className="text-xs font-semibold opacity-75">{props.children}</Line>
);

/** CPU, memory and volume: one number out of a whole, in three looks. */
interface Gauge {
  caption: string;
  /** The value alone ("23%", "Muted"), for big-number and the bar's corner. */
  value: string;
  /** One line for the text format ("CPU 23%", "RAM 7.1/15.5 GB"). */
  text: string;
  /** 0..1 for the bar; null = no data. */
  fraction: number | null;
  dim?: boolean;
}

function gauge(source: StatusSource, label: string | undefined, v: unknown): Gauge {
  const nodata = v === undefined;
  if (source === 'sys.cpu') {
    const caption = label || 'CPU';
    const value = nodata ? NO_DATA : pct((v as CpuValue).percent);
    return {
      caption,
      value,
      text: `${caption} ${value}`,
      fraction: nodata ? null : (v as CpuValue).percent / 100,
    };
  }
  if (source === 'sys.mem') {
    const caption = label || 'RAM';
    if (nodata) return { caption, value: NO_DATA, text: `${caption} ${NO_DATA}`, fraction: null };
    const m = v as MemValue;
    const fraction = m.totalBytes > 0 ? m.usedBytes / m.totalBytes : 0;
    return {
      caption,
      value: pct(fraction * 100),
      text: `${caption} ${gb(m.usedBytes)}/${gb(m.totalBytes)} GB`,
      fraction,
    };
  }
  // volume
  const caption = label || 'Vol';
  if (nodata) return { caption, value: NO_DATA, text: `${caption} ${NO_DATA}`, fraction: null };
  const vol = v as VolumeValue;
  const value = vol.muted ? 'Muted' : pct(vol.percent);
  return {
    caption,
    value,
    // "Muted" says it all; a custom label still names the tile.
    text: vol.muted && !label ? value : `${caption} ${value}`,
    fraction: Math.min(1, vol.percent / 100),
    dim: vol.muted,
  };
}

function GaugeBody({ g, format }: { g: Gauge; format: StatusFormat }) {
  if (format === 'big-number') {
    return (
      <>
        <Big>{g.value}</Big>
        <Caption>{g.caption}</Caption>
      </>
    );
  }
  if (format === 'bar') {
    return (
      <div className="flex w-full min-w-0 flex-col gap-1.5 px-3">
        <div className="flex min-w-0 items-baseline justify-between gap-2 text-sm font-semibold">
          <span className="min-w-0 truncate">{g.caption}</span>
          <span className="shrink-0 tabular-nums">{g.value}</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-black/25" role="presentation">
          <div
            data-testid="status-bar"
            className={`h-full rounded-full bg-current transition-[width] duration-500 ${g.dim ? 'opacity-40' : ''}`}
            style={{ width: `${Math.round((g.fraction ?? 0) * 100)}%` }}
          />
        </div>
      </div>
    );
  }
  return (
    // On a narrow tile the value goes to a second line instead of being cut off.
    <Line wrap className={`text-base font-semibold tabular-nums ${g.dim ? 'opacity-70' : ''}`}>
      {g.text}
    </Line>
  );
}

function MediaBody({ label, v }: { label?: string; v: unknown }) {
  if (v === undefined) {
    return (
      <>
        <Caption>{label || 'Now playing'}</Caption>
        <Line className="text-base font-semibold">{NO_DATA}</Line>
      </>
    );
  }
  const m = v as NowPlayingValue;
  if (!m) {
    return (
      <>
        {label && <Caption>{label}</Caption>}
        <Line className="text-sm opacity-70">Nothing playing</Line>
      </>
    );
  }
  const Icon =
    m.status === 'playing' ? CirclePlay : m.status === 'paused' ? CirclePause : CircleStop;
  return (
    <>
      {label && <Caption>{label}</Caption>}
      <span className="flex max-w-full min-w-0 items-center gap-1.5 px-2">
        <Icon className="h-4 w-4 shrink-0" aria-label={m.status} />
        <span className="min-w-0 truncate text-sm font-semibold">{m.title || 'Unknown title'}</span>
      </span>
      {m.artist && <Line className="text-xs opacity-80">{m.artist}</Line>}
    </>
  );
}

function GitBody({ label, repo, v }: { label?: string; repo?: string; v: unknown }) {
  const caption = label || (repo ? basename(repo) : 'Git');
  if (v === undefined) {
    return (
      <>
        <Caption>{caption}</Caption>
        <Line className="text-base font-semibold">{NO_DATA}</Line>
      </>
    );
  }
  const g = v as GitValue;
  if ('error' in g) {
    return (
      <>
        <Caption>{caption}</Caption>
        <Line className="text-xs opacity-50">{g.error}</Line>
      </>
    );
  }
  return (
    <>
      <Caption>{caption}</Caption>
      <span className="flex max-w-full min-w-0 items-center gap-1 px-2 text-sm font-semibold">
        <GitBranch className="h-4 w-4 shrink-0" />
        <span className={`min-w-0 truncate ${g.branch === null ? 'italic' : ''}`}>
          {g.branch ?? 'detached'}
        </span>
        {g.changed > 0 && (
          <span className="flex shrink-0 items-center gap-0.5" aria-label={`${g.changed} changed`}>
            <span className="h-2 w-2 rounded-full bg-amber-400" data-testid="git-dirty" />
            <span className="text-xs">{g.changed}</span>
          </span>
        )}
      </span>
      {(g.ahead > 0 || g.behind > 0) && (
        <Line className="text-xs tabular-nums opacity-80">
          {[g.ahead > 0 && `↑${g.ahead}`, g.behind > 0 && `↓${g.behind}`].filter(Boolean).join(' ')}
        </Line>
      )}
    </>
  );
}

function ClockBody({ label }: { label?: string }) {
  const now = useMinute();
  return (
    <>
      {label && <Caption>{label}</Caption>}
      <Big>{hhmm(now)}</Big>
      <Line className="text-xs opacity-75">
        {now.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}
      </Line>
    </>
  );
}

function WindowBody({ label }: { label?: string }) {
  const ctx = useFocus((s) => s.ctx);
  const w = ctx?.window;
  const app = !ctx || !ctx.shellAvailable ? NO_DATA : w ? shortAppName(w) : 'Desktop';
  return (
    <>
      <Caption>{label || 'Focused app'}</Caption>
      <Line className="text-base font-semibold">{app}</Line>
      {w?.title && w.title !== app && <Line className="text-xs opacity-75">{w.title}</Line>}
    </>
  );
}

const CLAUDE_LOOK: Record<ClaudeState, { text: string; dot: string }> = {
  working: { text: 'Working…', dot: 'bg-sky-400' },
  'needs-input': { text: 'Needs input', dot: 'bg-amber-400 animate-pulse' },
  background: { text: 'Working in the background', dot: 'bg-sky-400' },
  done: { text: 'Done', dot: 'bg-emerald-400' },
  idle: { text: 'Stopped', dot: 'bg-slate-400' },
  error: { text: 'Stopped on an error', dot: 'bg-red-400' },
};

function ClaudeBody({ label, v }: { label?: string; v: unknown }) {
  const newest = v === undefined ? undefined : (v as ClaudeValue).sessions[0];
  if (!newest) {
    return (
      <>
        <Caption>{label || 'Claude'}</Caption>
        <Line className="text-sm opacity-70">{v === undefined ? NO_DATA : 'No session'}</Line>
      </>
    );
  }
  const look = CLAUDE_LOOK[newest.state];
  return (
    <>
      <Caption>{label || newest.project || 'Claude'}</Caption>
      <span className="flex max-w-full min-w-0 items-center gap-1.5 px-2">
        <span
          className={`h-2.5 w-2.5 shrink-0 rounded-full ${look.dot}`}
          data-testid="claude-state"
          data-state={newest.state}
        />
        <span className="min-w-0 truncate text-sm font-semibold">{look.text}</span>
      </span>
      {newest.message && <Line className="text-xs opacity-80">{newest.message}</Line>}
    </>
  );
}

/**
 * Vibrates, plays a sound and says it when the newest Claude session changes to needs-input or done.
 * Only a change counts: the first value after mounting or reconnecting (`undefined` before it)
 * is just remembered, so opening the app or a reconnect never buzzes, chimes or speaks.
 * `background` is silent: "done" comes when the work is really finished.
 */
export function useClaudeAlerts(value: unknown): void {
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (value === undefined) {
      last.current = undefined;
      return;
    }
    const s = (value as ClaudeValue).sessions[0];
    const now = s ? `${s.sessionId}\n${s.state}` : '';
    const prev = last.current;
    last.current = now;
    if (prev === undefined || prev === now || !s) return;
    if (s.state === 'needs-input') {
      haptics.needsInput();
      sound.claudeNeedsInput();
    } else if (s.state === 'done') {
      haptics.done();
      sound.claudeDone();
    }
    announce.claude(s);
  }, [value]);
}

/** What the tile shows for `props`, given the key's value (ignored by deck-local sources). */
export function StatusBody(props: { tile: Tile; props: StatusProps; value: unknown }) {
  const { source, format, repo } = props.props;
  const label = props.tile.label;
  let body: ReactNode;
  switch (source) {
    case 'clock':
      body = <ClockBody label={label} />;
      break;
    case 'window.active':
      body = <WindowBody label={label} />;
      break;
    case 'media.nowPlaying':
      body = <MediaBody label={label} v={props.value} />;
      break;
    case 'git':
      body = <GitBody label={label} repo={repo} v={props.value} />;
      break;
    case 'claude':
      body = <ClaudeBody label={label} v={props.value} />;
      break;
    default:
      body = (
        <GaugeBody
          g={gauge(source, label, props.value)}
          format={FORMATS_FOR[source].includes(format) ? format : 'text'}
        />
      );
  }
  return (
    <span
      className="@container flex w-full min-w-0 flex-col items-center justify-center gap-1"
      data-source={source}
      data-nodata={props.value === undefined || undefined}
    >
      {body}
    </span>
  );
}

/**
 * Static face for the editor, the inspector and the drag ghost: never asks the PC for
 * anything, so values show as "no data" (the clock and focused app are local and live).
 */
export function StatusPreview({ tile }: TilePreviewProps) {
  return <StatusBody tile={tile} props={readProps(tile).props} value={undefined} />;
}

/** The live tile: subscribes to its key while on screen, and runs its action when tapped. */
export function StatusTile({ tile, host, disabled, onNavigate }: TileRenderProps) {
  // Destructured: the React compiler lint treats an object whose member feeds `ref` as a ref.
  const { attach, attributes, listeners, style, lifted } = host;
  const { flash, flashCls, press } = useTilePress(tile, onNavigate);
  const { props, valid } = readProps(tile);
  const value = useStateKey(valid ? stateKeyOf(props) : null);
  useClaudeAlerts(props.source === 'claude' ? value : undefined);
  const surface = tileSurface(tile);
  const act = !!tile.action;
  // Claude waiting on the user: the tap also shows what it is asking (its action still runs).
  const onPress = () => {
    const asking = props.source === 'claude' ? askingSession(value) : undefined;
    if (asking && !isEditing()) claudePopupStore.getState().open(asking.sessionId);
    void press();
  };

  return (
    <button
      type="button"
      ref={attach}
      {...attributes}
      {...listeners}
      onClick={onPress}
      // A display without an action is never dimmed: it isn't a dead button, just a readout.
      disabled={disabled && act}
      // Over dnd-kit's own (true while reordering is off): a readout is not a disabled control.
      aria-disabled={undefined}
      style={{ ...style, ...surface.style, touchAction: 'manipulation' }}
      data-flash={flash}
      data-color={surface.base}
      data-tile={tile.id}
      className={`flex min-h-0 min-w-0 flex-col items-center justify-center overflow-hidden rounded-3xl transition-[transform,filter] duration-100 disabled:opacity-40 disabled:saturate-50 ${act ? 'active:scale-[0.93] active:brightness-125' : ''} ${surface.text} ${flashCls} ${lifted ? 'opacity-30' : ''}`}
    >
      <StatusBody tile={tile} props={props} value={value} />
    </button>
  );
}
