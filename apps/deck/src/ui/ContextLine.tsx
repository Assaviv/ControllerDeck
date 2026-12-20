import { useEffect, useState } from 'react';
import type { Context } from '@controllerdeck/protocol';
import { socket } from '../net/socket';

/** Debug line: the PC's focused window, from the daemon's `context` messages. */
export function ContextLine() {
  const [ctx, setCtx] = useState<Context | null>(null);
  useEffect(() => socket.onMessage((m) => m.type === 'context' && setCtx(m)), []);
  if (!ctx) return null;
  const w = ctx.window;
  const text = !ctx.shellAvailable
    ? 'GNOME extension not available'
    : w
      ? `${w.appId ?? w.wmClass ?? '?'} — ${w.title}`
      : 'No focused window';
  return (
    <div className="truncate px-4 pt-1 text-xs text-slate-500" data-testid="context-line">
      {text}
    </div>
  );
}
