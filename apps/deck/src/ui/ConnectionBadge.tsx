import { useConnLabel } from '../net/connection';
import type { ConnState } from '../net/socket';

const DOT: Record<ConnState, string> = {
  open: 'bg-emerald-500',
  connecting: 'bg-amber-400 animate-pulse',
  closed: 'bg-rose-500',
};

export function ConnectionBadge({ state }: { state: ConnState }) {
  const label = useConnLabel(state);
  return (
    <div className="flex items-center gap-2 text-sm text-slate-300" role="status">
      <span className={`h-2.5 w-2.5 rounded-full ${DOT[state]}`} />
      {label}
    </div>
  );
}
