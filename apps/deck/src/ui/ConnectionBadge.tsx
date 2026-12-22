import { Bluetooth, Cable } from 'lucide-react';
import { useConnection, useConnLabel, useShownKind } from '../net/connection';
import { socket, type ConnState } from '../net/socket';

const DOT: Record<ConnState, string> = {
  open: 'bg-emerald-500',
  connecting: 'bg-amber-400 animate-pulse',
  closed: 'bg-rose-500',
};

/** Cable or Bluetooth, whichever is in use (the text next to it says so too). */
export function ConnectionIcon() {
  const kind = useShownKind();
  if (!kind) return null;
  const Icon = kind === 'bluetooth' ? Bluetooth : Cable;
  return <Icon className="h-4 w-4 shrink-0" aria-hidden />;
}

export function ConnectionBadge({ state }: { state: ConnState }) {
  const label = useConnLabel(state);
  const canConnect = useConnection((s) => s.granted && s.mode !== 'usb' && !s.outdated);
  return (
    <div className="flex items-center gap-2 text-sm text-slate-300">
      <div className="flex items-center gap-2" role="status">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[state]}`} />
        <ConnectionIcon />
        {label}
      </div>
      {state === 'closed' && canConnect && (
        <button className="shrink-0 rounded-lg bg-sky-600 px-3 py-1.5" onClick={socket.retryNow}>
          Connect
        </button>
      )}
    </div>
  );
}
