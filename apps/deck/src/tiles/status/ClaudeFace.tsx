import type { ReactNode } from 'react';
import type {
  ClaudeSession,
  ClaudeUsageValue,
  ClaudeValue,
  StatusFormat,
  UsageLimit,
} from '@controllerdeck/protocol';
import { usePcNow } from '../../state/status';
import {
  agentCounts,
  CLAUDE_LOOK,
  contextView,
  count,
  dollars,
  duration,
  hasReset,
  limitName,
  limitOf,
  moment,
  RESET_TEXT,
  resetText,
  sessionOf,
  staleText,
  totalTokens,
  USAGE_STATES,
} from '../../ui/claudeText';
import { LevelBar, levelCls } from '../../ui/LevelBar';
import { Big, Caption, NO_DATA } from './parts';

// Faces of the small Claude tiles (09/03): one fact about one session. Numbers wrap to a new
// line instead of being cut, so a 1×1 tile never shows half of one.

/** One fact, ready for any of the three looks. */
interface Fact {
  /** The number alone. Without it (`words` instead) every look shows text. */
  value?: string;
  /** The first line of the text look, when it says more than `value`. */
  text?: string;
  /** Smaller lines under it, in the text look. */
  more?: (string | undefined)[];
  /** Shown in every look, e.g. how old the value is. */
  note?: string;
  words?: string;
  percent?: number;
}

const Small = (props: { children: ReactNode }) => (
  <span className="max-w-full px-1 text-center text-xs leading-tight tabular-nums opacity-80">
    {props.children}
  </span>
);

export function FactBody(props: { caption: string; fact: Fact; format: StatusFormat }) {
  const { caption, fact, format } = props;
  const { value, percent } = fact;
  const note = fact.note && <Small>{fact.note}</Small>;
  if (value === undefined) {
    return (
      <>
        <Caption>{caption}</Caption>
        <span className="max-w-full px-1.5 text-center text-sm leading-tight font-semibold opacity-80">
          {fact.words ?? NO_DATA}
        </span>
        {note}
      </>
    );
  }
  if (format === 'big-number') {
    return (
      <>
        <span className={`max-w-full ${levelCls(percent)}`}>
          <Big>{value}</Big>
        </span>
        <Caption>{caption}</Caption>
        {note}
      </>
    );
  }
  if (format === 'bar' && percent !== undefined) {
    return (
      <>
        <div className="flex w-full min-w-0 flex-col gap-1.5 px-2.5">
          {/* The bar has a name of its own for screen readers: "Context, 62 percent". */}
          <div
            aria-hidden
            className="flex flex-wrap items-baseline justify-between gap-x-1 text-sm font-semibold"
          >
            <span className="max-w-full truncate">{caption}</span>
            <span className={`shrink-0 tabular-nums ${levelCls(percent)}`}>{value}</span>
          </div>
          {/* Inside a button only text is read, not a meter. */}
          <span className="sr-only">{`${caption}, ${percent} percent`}</span>
          <LevelBar label={caption} percent={percent} />
        </div>
        {note}
      </>
    );
  }
  return (
    <>
      <Caption>{caption}</Caption>
      <span
        className={`max-w-full px-1 text-center text-base leading-tight font-semibold tabular-nums ${levelCls(percent)}`}
      >
        {fact.text ?? value}
      </span>
      {fact.more?.map((line) => line && <Small key={line}>{line}</Small>)}
      {note}
    </>
  );
}

function contextFact(s: ClaudeSession): Fact {
  const c = contextView(s.context);
  if (!c) return {};
  if (c.percent === undefined)
    return { value: c.tokens, text: c.tokens && `${c.tokens} tokens`, words: c.busy };
  return { value: `${c.percent}%`, more: [c.tokens], percent: c.percent };
}

function agentsFact(s: ClaudeSession): Fact {
  const { working, quiet, done } = agentCounts(s.subagents);
  const lines = [
    working > 0 && `${working} working`,
    quiet > 0 && `${quiet} no news`,
    done > 0 && `${done} done`,
  ].filter((l) => l !== false);
  if (!lines.length) return { words: 'None' };
  return { value: String(working), text: lines[0], more: lines.slice(1) };
}

function tokensFact(s: ClaudeSession, now: number): Fact {
  const t = s.tokens;
  if (!t) return {};
  const total = count(totalTokens(t));
  return {
    value: total,
    text: `${total} tokens`,
    more: [t.costUsd === undefined ? undefined : `about ${dollars(t.costUsd)}`],
    // The start of the session wasn't counted, so the total alone would mislead.
    note: t.since === undefined ? undefined : `since ${moment(t.since, now)}`,
  };
}

/** What Claude does now and for how long, or its state when it isn't using a tool. */
function ActivityBody(props: { caption: string; session: ClaudeSession; now?: number }) {
  const { session: s } = props;
  const now = usePcNow(props.now);
  const activity = s.state === 'working' ? s.activity : undefined;
  const since = activity?.since ?? (s.state === 'working' ? s.turnStartedAt : undefined);
  return (
    <>
      <Caption>{props.caption}</Caption>
      <span
        dir="auto"
        className="line-clamp-3 max-w-full px-1.5 text-center text-sm leading-tight font-semibold break-words"
      >
        {activity?.text ?? CLAUDE_LOOK[s.state].text}
      </span>
      {since !== undefined && <Small>{duration(now - since)}</Small>}
    </>
  );
}

function TokensBody(props: {
  caption: string;
  session: ClaudeSession;
  format: StatusFormat;
  now?: number;
}) {
  const now = usePcNow(props.now);
  const fact = tokensFact(props.session, now);
  return <FactBody caption={props.caption} fact={fact} format={props.format} />;
}

const CAPTIONS = {
  'claude.context': 'Context',
  'claude.agents': 'Agents',
  'claude.activity': 'Activity',
  'claude.tokens': 'Tokens',
};

export function ClaudeFace(props: {
  source: keyof typeof CAPTIONS;
  format: StatusFormat;
  project?: string;
  label?: string;
  value: unknown;
  now?: number;
}) {
  const { source, format, project } = props;
  const caption = props.label || CAPTIONS[source];
  const session =
    props.value === undefined ? undefined : sessionOf(props.value as ClaudeValue, project);
  let fact: Fact;
  if (!session) fact = { words: props.value === undefined ? NO_DATA : 'No session' };
  else if (source === 'claude.activity')
    return <ActivityBody caption={caption} session={session} now={props.now} />;
  else if (source === 'claude.tokens')
    return <TokensBody caption={caption} session={session} format={format} now={props.now} />;
  else if (source === 'claude.context') fact = contextFact(session);
  else fact = agentsFact(session);
  return <FactBody caption={caption} fact={fact} format={format} />;
}

const LIMIT_NAMES: Record<UsageLimit, string> = {
  '5h': '5 hours',
  week: 'Week',
  tightest: 'Plan usage',
};

/** How much of the plan is used. For the whole account, so there is no session to pick. */
export function UsageFace(props: {
  format: StatusFormat;
  limit?: UsageLimit;
  label?: string;
  value: unknown;
  now?: number;
}) {
  const now = usePcNow(props.now);
  const want = props.limit ?? 'week';
  const v = props.value as ClaudeUsageValue | undefined;
  const row = v?.state === 'ok' ? limitOf(v.limits, want, now) : undefined;
  let fact: Fact;
  if (!v) fact = {};
  else if (v.state !== 'ok') fact = { words: USAGE_STATES[v.state] };
  else if (!row) fact = { words: v.limits.length ? 'Not in your plan' : USAGE_STATES['no-limits'] };
  else if (hasReset(row, now)) fact = { words: RESET_TEXT };
  else {
    const percent = Math.round(row.percent);
    fact = {
      value: `${percent}%`,
      percent,
      more: [resetText(row, now)],
      note: staleText(v.at, now),
    };
  }
  const caption = props.label || (row ? limitName(row) : LIMIT_NAMES[want]);
  return <FactBody caption={caption} fact={fact} format={props.format} />;
}
