import { Settings as Gear } from 'lucide-react';
import { useConnLabel } from '../net/connection';
import { ConnectionIcon } from './ConnectionBadge';
import type { ConnState } from '../net/socket';
import { shortAppName, useFocus } from '../state/focus';

const DOT: Record<ConnState, string> = {
  open: 'bg-emerald-400',
  connecting: 'bg-amber-400 animate-pulse',
  closed: 'bg-rose-500',
};

/** What the status tile says about the PC: the focused app, or the connection state. */
export function useStatusText(conn: ConnState): string {
  const ctx = useFocus((s) => s.ctx);
  const label = useConnLabel(conn);
  if (conn !== 'open' || !ctx || !ctx.shellAvailable) return label;
  return ctx.window ? shortAppName(ctx.window) : 'Desktop';
}

/**
 * The one built-in grid cell: connection dot, focused app and a gear. Tapping it opens
 * Settings. It lives in the grid so the buttons can use the whole screen.
 */
export function StatusTile(props: {
  conn: ConnState;
  onOpen: () => void;
  style?: React.CSSProperties;
}) {
  const text = useStatusText(props.conn);
  const label = useConnLabel(props.conn);
  return (
    <button
      aria-label={`Settings (${label})`}
      data-testid="status-tile"
      onClick={props.onOpen}
      style={props.style}
      className="flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 rounded-3xl bg-slate-800/80 text-slate-200 ring-1 ring-white/10 transition-transform duration-100 active:scale-[0.93]"
    >
      <span className="flex items-center gap-2">
        <span role="status" className={`h-3 w-3 rounded-full ${DOT[props.conn]}`} />
        <ConnectionIcon />
        <Gear className="h-6 w-6 opacity-80" />
      </span>
      <span className="line-clamp-2 max-w-full px-2 text-center text-sm font-semibold break-words">
        {text}
      </span>
    </button>
  );
}
