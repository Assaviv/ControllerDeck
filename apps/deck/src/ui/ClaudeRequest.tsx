import type { ClaudeAskMessage, ClaudeRequest } from '@controllerdeck/protocol';
import { exactPieces } from './exactText';

// The complete request in the Claude sheet (09/05). Never shortened and never in a box that
// scrolls by itself: whoever gets to the end has passed all of it.

/** `prose`: sentences to read, which keep the order of their own language. */
function Pieces({ text, prose }: { text: string; prose?: boolean }) {
  return exactPieces(text).map((p, i) => {
    if ('text' in p) return p.text;
    if ('rtl' in p) return prose ? p.rtl : <bdi key={i}>{p.rtl}</bdi>;
    if (prose && 'mark' in p && p.mark === 'U+FE0F') return null; // only makes an emoji colourful
    if ('mark' in p)
      return (
        <mark
          key={i}
          className="mx-0.5 rounded whitespace-nowrap bg-amber-300 px-1 text-xs font-bold text-black"
        >
          {p.mark}
        </mark>
      );
    return (
      <span key={i}>
        {/* Tells a real line break from a long line that wraps. */}
        <span aria-hidden className="text-slate-500 select-none">
          ↵
        </span>
        {'\n'}
      </span>
    );
  });
}

/** `Exact` for a single line inside other text (a tool's name, an option). */
export const ExactInline = ({ text }: { text: string }) => (
  <span dir="ltr" className="whitespace-break-spaces [unicode-bidi:isolate] wrap-anywhere">
    <Pieces text={text} />
  </span>
);

const Prose = ({ text }: { text: string }) => (
  <bdi className="whitespace-pre-wrap wrap-anywhere">
    <Pieces prose text={text} />
  </bdi>
);

const LOOK: Record<string, string> = {
  'Old text': 'border-l-4 border-rose-500 bg-rose-950/60',
  'New text': 'border-l-4 border-emerald-500 bg-emerald-950/60',
};

function Fields({ r }: { r: Extract<ClaudeRequest, { kind: 'permission' }> }) {
  return (
    <>
      <p className="mb-2 text-sm text-slate-400">
        Wants to use{' '}
        <span className="font-semibold text-slate-100">
          <ExactInline text={r.tool} />
        </span>
      </p>
      <dl className="flex flex-col gap-2">
        {r.fields.map((f, i) => (
          <div key={i}>
            <dt className="mb-1 text-xs text-slate-400">
              <ExactInline text={f.name} />
            </dt>
            <dd>
              {f.text === '' ? (
                <span className="text-sm text-slate-500 italic">empty</span>
              ) : (
                <pre
                  dir="ltr"
                  className={`rounded-xl p-3 font-mono text-sm whitespace-break-spaces [tab-size:4] wrap-anywhere ${LOOK[f.name] ?? 'bg-slate-800'}`}
                >
                  <Pieces text={f.text} />
                </pre>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function Questions({ r }: { r: Extract<ClaudeRequest, { kind: 'question' }> }) {
  return (
    <div className="flex flex-col gap-4">
      {r.questions.map((q, i) => (
        <section key={i}>
          <QuestionHead q={q} />
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            {q.options.map((o, j) => (
              <li key={j}>
                <OptionText o={o} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

type Question = Extract<ClaudeRequest, { kind: 'question' }>['questions'][number];

export function QuestionHead({ q }: { q: Question }) {
  return (
    <>
      {q.header && (
        <span className="mb-1 inline-block rounded-md bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
          <Prose text={q.header} />
        </span>
      )}
      <p dir="auto" className="font-medium whitespace-pre-wrap wrap-anywhere">
        <Pieces prose text={q.question} />
      </p>
      {q.multiSelect && <p className="text-xs text-slate-500">Several can be picked</p>}
    </>
  );
}

export function OptionText({ o }: { o: Question['options'][number] }) {
  return (
    <>
      <span className="font-semibold">
        <Prose text={o.label} />
      </span>
      {o.description && (
        <span className="text-slate-400">
          {' '}
          — <Prose text={o.description} />
        </span>
      )}
      {o.preview && (
        <pre className="mt-1 rounded-lg bg-slate-950 p-2 text-xs whitespace-break-spaces wrap-anywhere">
          <Pieces text={o.preview} />
        </pre>
      )}
    </>
  );
}

export type OpenRequest = ClaudeAskMessage & { ask: object };

/** What Claude waits for, and who asks. `asButtons`: the question itself follows, as a form. */
export function ClaudeRequestView({ m, asButtons }: { m: OpenRequest; asButtons: boolean }) {
  const { agent, request } = m.ask;
  return (
    <section data-testid="claude-request">
      <p className="mb-1 flex items-baseline justify-between gap-3 text-sm text-slate-400">
        <span>
          {agent ? (
            <>
              Subagent <bdi className="font-semibold text-slate-100">{agent}</bdi>
            </>
          ) : (
            'Main conversation'
          )}
        </span>
        {m.total > 1 && <span className="shrink-0 tabular-nums">1 of {m.total}</span>}
      </p>
      {request.kind === 'permission' ? (
        <Fields r={request} />
      ) : (
        !asButtons && <Questions r={request} />
      )}
      {request.cut && (
        <p className="mt-2 font-semibold text-amber-300">
          Cut: this is only the start. See the rest on the PC.
        </p>
      )}
    </section>
  );
}
