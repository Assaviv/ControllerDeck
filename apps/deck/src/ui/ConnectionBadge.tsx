import type { ConnState } from '../net/socket';

const STYLES: Record<ConnState, { label: string; cls: string }> = {
  open: { label: 'Connected', cls: 'bg-emerald-500' },
  connecting: { label: 'Connecting…', cls: 'bg-amber-400 animate-pulse' },
  closed: { label: 'Plug in the cable', cls: 'bg-rose-500' },
};

export function ConnectionBadge({ state }: { state: ConnState }) {
  const s = STYLES[state];
  return (
    <div className="flex items-center gap-2 text-sm text-slate-300" role="status">
      <span className={`h-2.5 w-2.5 rounded-full ${s.cls}`} />
      {s.label}
    </div>
  );
}
