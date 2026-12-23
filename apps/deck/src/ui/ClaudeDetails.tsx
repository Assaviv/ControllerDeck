import type { ReactNode } from 'react';
import type { ClaudeSession, ClaudeSubagent, ClaudeUsageValue } from '@controllerdeck/protocol';
import { usePcNow, useStateKey } from '../state/status';
import {
  CLAUDE_LOOK,
  contextView,
  count,
  creditsText,
  dollars,
  duration,
  hasReset,
  limitName,
  moment,
  RESET_TEXT,
  resetText,
  sessionLook,
  staleText,
  totalTokens,
  USAGE_STATES,
} from './claudeText';
import { LevelBar, levelCls } from './LevelBar';

// The parts of the Claude detail sheet (09/03). A part without data is left out completely,
// with its heading.

export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 text-sm font-semibold text-slate-400">{title}</h3>
      {children}
    </section>
  );
}

/** A line with something on the right that is never cut. */
export function Row(props: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="min-w-0 break-words">{props.children}</span>
      {props.right && (
        <span className="shrink-0 text-sm text-slate-400 tabular-nums">{props.right}</span>
      )}
    </div>
  );
}

/** A bar with its name and number above it, and a line about it below. */
export function Meter(props: { name: string; percent: number; detail?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div aria-hidden className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate">{props.name}</span>
        <span className={`shrink-0 font-semibold tabular-nums ${levelCls(props.percent)}`}>
          {props.percent}%
        </span>
      </div>
      <LevelBar label={props.name} percent={props.percent} />
      {props.detail && <p className="text-sm text-slate-400 tabular-nums">{props.detail}</p>}
    </div>
  );
}

function State({ s, now }: { s: ClaudeSession; now: number }) {
  const look = s.quiet ? sessionLook(s) : CLAUDE_LOOK[s.state];
  const working = s.state === 'working';
  // The whole turn while it works, else the time in this state.
  const since = working && !s.quiet ? s.turnStartedAt : s.since && sessionLook(s).since;
  return (
    <section>
      <Row right={since !== undefined && duration(now - since)}>
        <span className="flex items-center gap-2 font-semibold">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${look.dot}`} />
          {look.text}
        </span>
      </Row>
      {s.error && <p className="mt-1 text-sm text-slate-300">{s.error.replaceAll('_', ' ')}</p>}
      {working && s.activity && (
        <div className="mt-1 text-slate-300">
          <Row right={duration(now - s.activity.since)}>
            <bdi>{s.activity.text}</bdi>
          </Row>
        </div>
      )}
    </section>
  );
}

function Context({ s }: { s: ClaudeSession }) {
  const c = contextView(s.context);
  if (!c) return null;
  if (c.percent !== undefined)
    return (
      <section>
        <Meter name="Context" percent={c.percent} detail={c.tokens && `${c.tokens} tokens`} />
      </section>
    );
  return <Part title="Context">{c.busy ?? `${c.tokens} tokens`}</Part>;
}

function agentTime(a: ClaudeSubagent, now: number): string {
  if (a.state === 'running') return a.quiet ? 'no news' : duration(now - a.startedAt);
  return a.endedAt === undefined ? 'done' : `done in ${duration(a.endedAt - a.startedAt)}`;
}

function Subagents({ s, now }: { s: ClaudeSession; now: number }) {
  if (!s.subagents?.length) return null;
  // Running ones first; the daemon sends them oldest first.
  const agents = [...s.subagents].sort(
    (a, b) => Number(a.state === 'done') - Number(b.state === 'done'),
  );
  return (
    <Part title="Subagents">
      <ul className="flex flex-col gap-2">
        {agents.map((a) => (
          <li key={a.id} className={a.state === 'done' ? 'opacity-60' : ''}>
            <Row right={agentTime(a, now)}>
              <bdi className="font-semibold">{a.type}</bdi>
              {a.description && <bdi className="block text-sm text-slate-400">{a.description}</bdi>}
            </Row>
          </li>
        ))}
      </ul>
    </Part>
  );
}

function Background({ s, now }: { s: ClaudeSession; now: number }) {
  const b = s.background;
  if (!b || (!b.tasks.length && b.nextWakeupAt === undefined)) return null;
  return (
    <Part title="In the background">
      <ul className="flex flex-col gap-1">
        {b.tasks.map((t, i) => (
          <li key={i}>
            <bdi className="font-semibold">{t.type}</bdi>
            {t.description && <bdi className="block text-sm text-slate-400">{t.description}</bdi>}
          </li>
        ))}
        {b.nextWakeupAt !== undefined && <li>Next wake-up at {moment(b.nextWakeupAt, now)}</li>}
      </ul>
    </Part>
  );
}

function Tokens({ s, now }: { s: ClaudeSession; now: number }) {
  const t = s.tokens;
  if (!t) return null;
  const since = t.since === undefined ? '' : ` since ${moment(t.since, now)}`;
  return (
    <Part title="Tokens">
      <p className="tabular-nums">{`${count(totalTokens(t))} used${since}`}</p>
      <p className="text-sm text-slate-400 tabular-nums">
        {`${count(t.input)} in · ${count(t.output)} out · ${count(t.cacheRead)} from the cache · ${count(t.cacheWrite)} into the cache`}
      </p>
      {t.costUsd !== undefined && (
        <p className="mt-1 tabular-nums">
          About {dollars(t.costUsd)}{' '}
          <span className="text-sm text-slate-400">Estimated, not your bill</span>
        </p>
      )}
    </Part>
  );
}

/**
 * How much of the plan is used. It subscribes by itself, and every subscription can make the
 * PC start a `claude` process: render it only while the sheet is open.
 */
export function PlanUsage() {
  const v = useStateKey('claude.usage') as ClaudeUsageValue | undefined;
  const now = usePcNow();
  if (!v) return null;
  if (v.state !== 'ok') return <Part title="Plan usage">{USAGE_STATES[v.state]}</Part>;
  const stale = staleText(v.at, now);
  const credits = v.credits && creditsText(v.credits);
  return (
    <Part title={stale ? `Plan usage ${stale}` : 'Plan usage'}>
      <div className="flex flex-col gap-3">
        {v.limits.map((l, i) =>
          hasReset(l, now) ? (
            <Row key={i} right={RESET_TEXT}>
              {limitName(l)}
            </Row>
          ) : (
            <Meter
              key={i}
              name={limitName(l)}
              percent={Math.round(l.percent)}
              detail={resetText(l, now)}
            />
          ),
        )}
        {credits && <Row right={credits}>Usage credits</Row>}
      </div>
    </Part>
  );
}

/** Everything about one session, below what it is asking. */
export function ClaudeDetails({ s }: { s: ClaudeSession }) {
  const now = usePcNow();
  return (
    <>
      <State s={s} now={now} />
      <Context s={s} />
      <PlanUsage />
      <Subagents s={s} now={now} />
      <Background s={s} now={now} />
      <Tokens s={s} now={now} />
    </>
  );
}
