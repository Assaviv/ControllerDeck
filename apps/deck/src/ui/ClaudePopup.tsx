import { useEffect } from 'react';
import type { ClaudeDetail, ClaudeSession, ClaudeValue } from '@controllerdeck/protocol';
import { Sheet } from '../builder/Sheet';
import { useClaudePopup } from '../state/claudePopup';
import { useStateKey } from '../state/status';

/** A session the popup has something to show for: needs input, with a detail or a message. */
export function askingSession(value: unknown): ClaudeSession | undefined {
  const s = value === undefined ? undefined : (value as ClaudeValue).sessions[0];
  return s?.state === 'needs-input' && (s.detail || s.message) ? s : undefined;
}

function Permission({ d }: { d: Extract<ClaudeDetail, { kind: 'permission' }> }) {
  return (
    <>
      <p className="mb-2 text-sm text-slate-400">
        Wants to use <span className="font-semibold text-slate-100">{d.tool}</span>
      </p>
      {d.summary && (
        <pre
          data-testid="claude-summary"
          className="max-h-64 overflow-auto rounded-xl bg-slate-800 p-3 font-mono text-sm break-all whitespace-pre-wrap"
        >
          {d.summary}
        </pre>
      )}
      {d.description && <p className="mt-2 text-sm text-slate-300">{d.description}</p>}
    </>
  );
}

function Questions({ d }: { d: Extract<ClaudeDetail, { kind: 'question' }> }) {
  return (
    <div className="flex flex-col gap-4">
      {d.questions.map((q, i) => (
        <section key={i}>
          {q.header && (
            <span className="mb-1 inline-block rounded-md bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
              {q.header}
            </span>
          )}
          <p className="font-medium">{q.question}</p>
          {q.multiSelect && <p className="text-xs text-slate-500">Several can be picked</p>}
          {/* A plain list, not buttons: the answer is given on the PC. */}
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            {q.options.map((o, j) => (
              <li key={j}>
                <span className="font-semibold">{o.label}</span>
                {o.description && <span className="text-slate-400"> — {o.description}</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * What Claude is waiting for, opened by tapping a Claude status tile that says "Needs input".
 * Read-only (answer on the PC). It closes by itself once that session stops needing input.
 * Only a tap outside edit mode opens it, and as a modal it covers the edit controls.
 */
export function ClaudePopup() {
  const id = useClaudePopup((s) => s.sessionId);
  const close = useClaudePopup((s) => s.close);
  const value = useStateKey(id ? 'claude' : null);
  const session =
    id && value !== undefined
      ? (value as ClaudeValue).sessions.find((s) => s.sessionId === id)
      : undefined;
  const shown = session?.state === 'needs-input' ? session : undefined;
  // No data (app in the background, PC offline) keeps it; a known other state closes it.
  const gone = id !== null && value !== undefined && !shown;
  useEffect(() => {
    if (gone) close();
  }, [gone, close]);
  if (!shown) return null;

  const d = shown.detail;
  return (
    <Sheet
      title={shown.project ? `Claude · ${shown.project}` : 'Claude needs input'}
      onClose={close}
      footer={
        <button type="button" className="w-full rounded-xl bg-slate-800 py-3" onClick={close}>
          Close
        </button>
      }
    >
      <div data-testid="claude-popup">
        {d?.kind === 'permission' && <Permission d={d} />}
        {d?.kind === 'question' && <Questions d={d} />}
        {/* Fallback when only a Notification told us (older Claude Code, hooks not rerun). */}
        {!d && <p className="text-slate-200">{shown.message}</p>}
        <p className="mt-4 text-xs text-slate-500">Answer on the PC.</p>
      </div>
    </Sheet>
  );
}
