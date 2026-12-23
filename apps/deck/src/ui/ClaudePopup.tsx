import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ClaudeDetail, ClaudeSession, ClaudeValue } from '@controllerdeck/protocol';
import { Sheet } from '../builder/Sheet';
import { useClaudeAsk } from '../state/claudeAsk';
import { useClaudePopup } from '../state/claudePopup';
import { useStateKey } from '../state/status';
import { ClaudeDetails, PlanUsage } from './ClaudeDetails';
import { answersQuestion, ClaudeAnswer } from './ClaudeAnswer';
import { ClaudeRequestView } from './ClaudeRequest';
import { sessionTabs, setupLine } from './claudeText';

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
 * What Claude waits for, from the session's status: shortened, or only the notification's text.
 * Shown until the PC has sent the complete request, and when there is none.
 */
function Asking({ s }: { s: ClaudeSession }) {
  const d = s.detail;
  if (s.state !== 'needs-input' || (!d && !s.message)) return null;
  return (
    <section>
      {d?.kind === 'permission' && <Permission d={d} />}
      {d?.kind === 'question' && <Questions d={d} />}
      {/* Fallback when only a Notification told us (older Claude Code, hooks not rerun). */}
      {!d && <p className="text-slate-200">{s.message}</p>}
      <p className="mt-4 text-xs text-slate-500">Answer on the PC.</p>
    </section>
  );
}

/**
 * One button per session. They wrap, but on a low landscape screen they share one line that
 * scrolls, or eight of them would push everything else out of sight.
 */
function Tabs(props: { sessions: ClaudeSession[]; id: string; onPick: (id: string) => void }) {
  const picked = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Not returned: newer Chromes give back a promise, which React would call as the clean-up.
    void picked.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [props.id]);
  return (
    <div
      role="group"
      aria-label="Sessions"
      // The padding leaves room for the ring, which scrolling would cut off.
      className="-m-1 flex flex-wrap gap-2 p-1 land:flex-nowrap land:overflow-x-auto land:[scrollbar-width:none]"
    >
      {sessionTabs(props.sessions).map(({ session: s, name }) => (
        <button
          key={s.sessionId}
          ref={s.sessionId === props.id ? picked : undefined}
          type="button"
          aria-pressed={s.sessionId === props.id}
          onClick={() => props.onPick(s.sessionId)}
          className={`flex min-h-11 max-w-[calc(50%-0.25rem)] shrink-0 scroll-mx-1 items-center gap-2 rounded-xl px-3 land:max-w-48 ${
            s.sessionId === props.id ? 'bg-sky-900/60 ring-2 ring-sky-400' : 'bg-slate-800'
          }`}
        >
          <bdi className="min-w-0 truncate">{name}</bdi>
          {s.state === 'needs-input' && (
            <span
              role="img"
              aria-label="needs input"
              className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400"
            />
          )}
        </button>
      ))}
    </div>
  );
}

/**
 * Everything about a Claude Code session (09/03), what it is asking first. Opened with
 * `claudePopupStore.getState().open(sessionId)`: by a Claude tile without an action, or by
 * the tile that says "Needs input". Opened for a question, it
 * closes by itself once that session stops needing input. Only a tap outside edit mode opens
 * it, and as a modal it covers the edit controls.
 */
export function ClaudePopup() {
  const isOpen = useClaudePopup((s) => s.isOpen);
  const id = useClaudePopup((s) => s.sessionId);
  const forQuestion = useClaudePopup((s) => s.forQuestion);
  const open = useClaudePopup((s) => s.open);
  const close = useClaudePopup((s) => s.close);
  const value = useStateKey(isOpen ? 'claude' : null) as ClaudeValue | undefined;
  const session = value?.sessions.find((s) => s.sessionId === id);
  const request = useClaudeAsk(isOpen ? id : null);
  const ask = request?.ask;
  // No data (app in the background, PC offline) keeps it; a known other state closes it, unless
  // another request is still open.
  const answered = forQuestion && value !== undefined && session?.state !== 'needs-input' && !ask;
  useEffect(() => {
    if (answered) close();
  }, [answered, close]);
  // The next request starts at its top, not where the last one's buttons were.
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ask?.askId && body.current?.parentElement) body.current.parentElement.scrollTop = 0;
  }, [ask?.askId]);
  // Without a session: the newest at this moment. Kept from then on, so the sheet doesn't
  // change to another one while it is read.
  const newest = isOpen && id === null ? value?.sessions[0]?.sessionId : undefined;
  useEffect(() => {
    if (newest) open(newest);
  }, [newest, open]);
  if (!isOpen || answered || (forQuestion && !value)) return null;

  const setup = session && setupLine(session);
  const name = session && (session.title ?? session.project);
  return (
    <Sheet
      title={name ? `Claude · ${name}` : 'Claude'}
      heading={
        name && (
          <>
            Claude · <bdi>{name}</bdi>
          </>
        )
      }
      onClose={close}
      footer={
        <button type="button" className="w-full rounded-xl bg-slate-800 py-3" onClick={close}>
          Close
        </button>
      }
    >
      <div ref={body} data-testid="claude-popup" className="flex flex-col gap-5">
        {setup && <p className="-mb-2 text-sm text-slate-400">{setup}</p>}
        {value && (value.sessions.length > 1 || (!session && value.sessions.length > 0)) && (
          <Tabs sessions={value.sessions} id={id ?? ''} onPick={(next) => open(next)} />
        )}
        {session ? (
          <>
            {request?.ended && (
              <p role="status" className="rounded-xl bg-slate-800 px-3 py-2">
                {/* Not to be read as the answer to the next one, which is below it. */}
                {ask ? 'The last request was answered ' : 'Answered '}
                {request.ended === 'pc' ? 'on the PC' : 'from a phone'}
              </p>
            )}
            {ask ? (
              <div>
                <ClaudeRequestView
                  m={{ ...request, ask }}
                  asButtons={answersQuestion({ ...request, ask })}
                />
                <ClaudeAnswer m={{ ...request, ask }} />
              </div>
            ) : (
              !request?.ended && <Asking s={session} />
            )}
            <ClaudeDetails s={session} />
          </>
        ) : (
          <>
            <p className="text-slate-300">
              {!value
                ? 'Waiting for the PC…'
                : id === null
                  ? 'No Claude session.'
                  : 'This session has ended.'}
            </p>
            {/* For the whole account, so it is there without a session too. */}
            <PlanUsage />
          </>
        )}
      </div>
    </Sheet>
  );
}
