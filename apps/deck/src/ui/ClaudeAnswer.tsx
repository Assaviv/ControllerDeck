import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ClaudeRequest } from '@controllerdeck/protocol';
import { sendAnswer, useAnswerState } from '../state/claudeAsk';
import { OptionText, QuestionHead, type OpenRequest } from './ClaudeRequest';

// Answering Claude from the phone (09/05). Below the request, not in the sheet's footer: to
// get here, the whole request has gone by.

/** Buttons do nothing until the request has been on screen this long. */
export const ARM_MS = 500;
export const HOLD_MS = 700;

/** False at first. Mount it anew (`key`) for every request. */
function useArmed(): boolean {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARM_MS);
    return () => clearTimeout(timer);
  }, []);
  return armed;
}

/** Has to be held, so that a stray tap does nothing. */
function HoldButton(props: { disabled: boolean; onHeld: () => void; children: ReactNode }) {
  const { disabled, onHeld } = props;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [holding, setHolding] = useState(false);
  const stop = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    setHolding(false);
  };
  const start = () => {
    if (disabled || timer.current !== undefined) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      stop();
      onHeld();
    }, HOLD_MS);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const isKey = (e: { key: string }) => e.key === 'Enter' || e.key === ' ';
  return (
    <button
      type="button"
      disabled={disabled}
      className="relative flex-1 overflow-hidden rounded-xl bg-emerald-800 py-3 font-semibold disabled:opacity-40"
      onPointerDown={(e) => e.isPrimary && e.button === 0 && start()}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onBlur={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (!isKey(e)) return;
        e.preventDefault();
        if (!e.repeat) start();
      }}
      onKeyUp={stop}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 bg-emerald-500"
        style={{
          width: holding ? '100%' : 0,
          transition: holding ? `width ${HOLD_MS}ms linear` : 'none',
        }}
      />
      <span className="relative">{props.children}</span>
    </button>
  );
}

function DenyButton(props: { disabled: boolean; onDeny: () => void }) {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onDeny}
      className="flex-1 rounded-xl bg-rose-800 py-3 font-semibold disabled:opacity-40"
    >
      Deny
    </button>
  );
}

function Permission(props: { askId: string; allow: boolean; cut: boolean; busy: boolean }) {
  const disabled = !useArmed() || props.busy;
  const decide = (decision: 'allow' | 'deny') => sendAnswer({ askId: props.askId, decision });
  return (
    <>
      {!props.allow && (
        <p className="mb-2 text-sm text-slate-400">
          {props.cut
            ? 'Too long to allow from here. Allow it on the PC.'
            : 'This can only be allowed on the PC.'}
        </p>
      )}
      <div className="flex gap-3">
        <DenyButton disabled={disabled} onDeny={() => decide('deny')} />
        {props.allow && (
          <HoldButton disabled={disabled} onHeld={() => decide('allow')}>
            Hold to allow once
          </HoldButton>
        )}
      </div>
    </>
  );
}

function Question(props: {
  askId: string;
  r: Extract<ClaudeRequest, { kind: 'question' }>;
  busy: boolean;
}) {
  const { questions } = props.r;
  const disabled = !useArmed() || props.busy;
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []));
  const toggle = (i: number, label: string) =>
    setPicked((all) =>
      all.map((labels, j) => {
        if (j !== i) return labels;
        if (labels.includes(label)) return labels.filter((l) => l !== label);
        return questions[i]!.multiSelect ? [...labels, label] : [label];
      }),
    );
  return (
    <div className="flex flex-col gap-4">
      {questions.map((q, i) => (
        <section key={i}>
          <QuestionHead q={q} />
          <div className="mt-2 flex flex-col gap-2">
            {q.options.map((o) => {
              const on = picked[i]!.includes(o.label);
              return (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={on}
                  disabled={disabled}
                  onClick={() => toggle(i, o.label)}
                  className={`min-h-11 rounded-xl px-3 py-2 text-left text-sm disabled:opacity-60 ${
                    on ? 'bg-sky-900/60 ring-2 ring-sky-400' : 'bg-slate-800'
                  }`}
                >
                  <OptionText o={o} />
                </button>
              );
            })}
          </div>
        </section>
      ))}
      <p className="text-xs text-slate-500">To answer something else, use the PC.</p>
      <div className="flex gap-3">
        <DenyButton
          disabled={disabled}
          onDeny={() => sendAnswer({ askId: props.askId, decision: 'deny' })}
        />
        <button
          type="button"
          disabled={disabled || picked.some((l) => l.length === 0)}
          onClick={() =>
            sendAnswer({
              askId: props.askId,
              // In the order offered, not the order tapped.
              labels: questions.map((q, i) =>
                q.options.map((o) => o.label).filter((l) => picked[i]!.includes(l)),
              ),
            })
          }
          className="flex-1 rounded-xl bg-sky-700 py-3 font-semibold disabled:opacity-40"
        >
          Send answer
        </button>
      </div>
    </div>
  );
}

/** Whether the question is shown here, with its options as buttons. */
export const answersQuestion = (m: OpenRequest) =>
  m.ask.request.kind === 'question' && m.ask.answer === 'all';

/** What this phone can do about the request. */
export function ClaudeAnswer({ m }: { m: OpenRequest }) {
  const { sent, error } = useAnswerState();
  const { askId, answer, request } = m.ask;
  const busy = sent === askId;
  if (!answer)
    return (
      <p className="mt-4 text-sm text-slate-400">
        {m.right
          ? 'This one can only be answered on the PC.'
          : 'Answer on the PC. To answer from here, turn on “Answer Claude from this phone” in Settings.'}
      </p>
    );
  return (
    // A new one for every request, so that nothing is carried over to the next.
    <div key={`${askId} ${answer}`} className="mt-4">
      {request.kind === 'question' && answer === 'all' ? (
        <Question askId={askId} r={request} busy={busy} />
      ) : (
        <Permission askId={askId} allow={answer === 'all'} cut={request.cut} busy={busy} />
      )}
      {(busy || error) && (
        <p role="status" className="mt-2 text-sm text-slate-300">
          {error ?? 'Sending…'}
        </p>
      )}
    </div>
  );
}
