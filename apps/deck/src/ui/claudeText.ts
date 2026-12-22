import type {
  ClaudeContext,
  ClaudeCredits,
  ClaudeLimit,
  ClaudeSession,
  ClaudeState,
  ClaudeSubagent,
  ClaudeTokens,
  ClaudeUsageValue,
  ClaudeValue,
  UsageLimit,
} from '@controllerdeck/protocol';

// Words and numbers about Claude Code sessions, shared by the tiles and the detail sheet
// (09/03). Every detail is optional: what is missing gives undefined, never a zero.

export const CLAUDE_LOOK: Record<ClaudeState, { text: string; dot: string }> = {
  working: { text: 'Working…', dot: 'bg-sky-400' },
  'needs-input': { text: 'Needs input', dot: 'bg-amber-400 animate-pulse' },
  background: { text: 'Working in the background', dot: 'bg-sky-400' },
  done: { text: 'Done', dot: 'bg-emerald-400' },
  idle: { text: 'Stopped', dot: 'bg-slate-400' },
  error: { text: 'Stopped on an error', dot: 'bg-red-400' },
};

/**
 * A session's state in a list or the sheet, and since when. One that went silent while working
 * is "No news", counted from its last event.
 */
export function sessionLook(s: ClaudeSession): { text: string; dot: string; since: number } {
  if (s.quiet) return { text: 'No news', dot: 'border-2 border-slate-300', since: s.at };
  const { text, dot } = CLAUDE_LOOK[s.state];
  // Before 09/06 the PC sent no `since`; its `at` was the last report about the state.
  return { text: text.replace('…', ''), dot, since: s.since ?? s.at };
}

/** The newest session, or the newest one of `project` (the list is newest first). */
export function sessionOf(value: ClaudeValue, project?: string): ClaudeSession | undefined {
  return project ? value.sessions.find((s) => s.project === project) : value.sessions[0];
}

/** "950", "124k", "1.2M". */
export function count(n: number): string {
  if (n < 1000) return String(n);
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
}

/** "45 s", "3 min", "1 h 5 min", "2 d". A clock that is slightly off never gives less than 0. */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h >= 24) return `${Math.floor(h / 24)} d`;
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
}

const UNITS: Record<string, string> = { s: 'second', min: 'minute', h: 'hour', d: 'day' };
/** A `duration` for a screen reader: "1 hour 5 minutes". */
export const spokenDuration = (text: string): string =>
  text.replace(
    /(\d+) (s|min|h|d)\b/g,
    (_, n: string, unit: string) => `${n} ${UNITS[unit]}${n === '1' ? '' : 's'}`,
  );

const DAY = 24 * 60 * 60 * 1000;
const pad2 = (n: number) => String(n).padStart(2, '0');

/** A moment as "15:00" today, "Fri 15:00" within a week, else "2 Jan 15:00". */
export function moment(at: number, now: number): string {
  const d = new Date(at);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (d.toDateString() === new Date(now).toDateString()) return time;
  const day = d.toLocaleDateString(
    'en-GB',
    Math.abs(at - now) < 6 * DAY ? { weekday: 'short' } : { day: 'numeric', month: 'short' },
  );
  return `${day} ${time}`;
}

export type Level = 'normal' | 'high' | 'full';
/** Judged on the rounded number, so the colour always fits the number shown. */
export const levelOf = (percent: number): Level =>
  percent >= 95 ? 'full' : percent >= 80 ? 'high' : 'normal';

/** `percent` only with a known window size. `busy`: words instead of a number. */
export interface ContextView {
  percent?: number;
  tokens?: string;
  busy?: string;
}
export function contextView(c: ClaudeContext | undefined): ContextView | undefined {
  if (c?.compaction === 'running') return { busy: 'Compacting…' };
  if (c?.tokens === undefined) return c?.compaction === 'done' ? { busy: 'Compacted' } : undefined;
  if (!c.window) return { tokens: count(c.tokens) };
  return {
    percent: Math.round((c.tokens / c.window) * 100),
    tokens: `${count(c.tokens)} of ${count(c.window)}`,
  };
}

/** How many subagents work, are done, or haven't been heard from. */
export function agentCounts(agents: readonly ClaudeSubagent[] = []) {
  const running = agents.filter((a) => a.state === 'running');
  const quiet = running.filter((a) => a.quiet).length;
  return { working: running.length - quiet, quiet, done: agents.length - running.length };
}

/** Everything the main conversation used, the parts read from the cache included. */
export const totalTokens = (t: ClaudeTokens) => t.input + t.output + t.cacheRead + t.cacheWrite;
export const dollars = (usd: number) => `$${usd.toFixed(2)}`;

const MODES: Record<string, string> = {
  default: 'Default mode',
  plan: 'Plan mode',
  acceptEdits: 'Accepts edits',
  auto: 'Auto mode',
  dontAsk: "Don't ask mode",
  bypassPermissions: 'Bypasses permissions',
};
/** The project, when the session's title doesn't start with it anyway ("Deck 2"). */
export const otherProject = (s: ClaudeSession): string | undefined =>
  s.title && s.project && !s.title.startsWith(s.project) ? s.project : undefined;

/** "Opus 5.6 · high effort · Plan mode", after the project if the title hides it; "" when nothing is known. */
export function setupLine(s: ClaudeSession): string {
  const mode = s.mode && (Object.hasOwn(MODES, s.mode) ? MODES[s.mode] : s.mode);
  return [otherProject(s), s.model, s.effort && `${s.effort} effort`, mode]
    .filter(Boolean)
    .join(' · ');
}

const needsInput = (s: ClaudeSession) => s.state === 'needs-input';

const byNumber = (a = 0, b = 0) => a - b;

/**
 * Sessions with a name each, for lists and tabs. Those that need input come first, the longest
 * waiting on top. The others are in the order they started, so nothing moves under a finger.
 * Before 09/06 the PC sent no titles: two of one project are "Deck" and "Deck 2" then.
 */
export function sessionTabs(sessions: readonly ClaudeSession[]) {
  const seen = new Map<string, number>();
  return [...sessions]
    .sort((a, b) => a.project.localeCompare(b.project) || (a.sessionId < b.sessionId ? -1 : 1))
    .map((session) => {
      const name = session.project || 'Claude';
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      return { session, name: session.title ?? (n > 1 ? `${name} ${n}` : name) };
    })
    .sort(({ session: a }, { session: b }) =>
      needsInput(a) && needsInput(b)
        ? byNumber(a.since, b.since)
        : Number(needsInput(b)) - Number(needsInput(a)) || byNumber(a.startedAt, b.startedAt),
    );
}

/** "1 waiting", "2 working", …: only what there is. */
export function sessionCounts(sessions: readonly ClaudeSession[]): string[] {
  const of = (name: string, is: (s: ClaudeSession) => boolean) => {
    const n = sessions.filter(is).length;
    return n ? [`${n} ${name}`] : [];
  };
  return [
    ...of('waiting', needsInput),
    ...of('working', (s) => !s.quiet && (s.state === 'working' || s.state === 'background')),
    ...of('no news', (s) => s.quiet === true),
    ...of('done', (s) => s.state === 'done'),
    ...of('stopped', (s) => s.state === 'idle' || s.state === 'error'),
  ];
}

// ---------- Plan usage (09/02) ----------

export const USAGE_STATES: Record<Exclude<ClaudeUsageValue['state'], 'ok'>, string> = {
  'signed-out': 'Not signed in',
  'no-limits': 'No plan limits',
  unavailable: 'Not available',
  'no-cli': 'Needs the Claude Code command line',
};

const KINDS: Record<string, string> = { session: '5 hours', weekly_all: 'Week' };
/** "Week", "Week · Opus"; a kind we don't know by its own label or name. */
export function limitName(l: ClaudeLimit): string {
  if (Object.hasOwn(KINDS, l.kind)) return KINDS[l.kind]!;
  if (!l.label) return l.kind.replaceAll('_', ' ');
  return l.group === 'weekly' ? `Week · ${l.label}` : l.label;
}

/** The same row in a sentence: "5 hour limit", "weekly limit", "weekly Opus limit". */
export function spokenLimit(l: ClaudeLimit): string {
  if (l.kind === 'session') return '5 hour limit';
  if (l.kind === 'weekly_all') return 'weekly limit';
  const name = l.label ?? l.kind.replaceAll('_', ' ');
  return `${l.label && l.group === 'weekly' ? 'weekly ' : ''}${name} limit`;
}

/** Its reset time has passed, so the percentage is from before: no number to show. */
export const hasReset = (l: ClaudeLimit, now: number) =>
  l.resetsAt !== undefined && l.resetsAt <= now;

/** The row for a tile's `limit`. The tightest is the one Claude Code marks, else the fullest. */
export function limitOf(
  limits: readonly ClaudeLimit[],
  want: UsageLimit,
  now: number,
): ClaudeLimit | undefined {
  if (want === '5h') return limits.find((l) => l.kind === 'session');
  if (want === 'week') return limits.find((l) => l.kind === 'weekly_all');
  const current = limits.filter((l) => !hasReset(l, now));
  const from = current.length ? current : limits;
  return from.find((l) => l.active) ?? [...from].sort((a, b) => b.percent - a.percent)[0];
}

/** "resets Fri 15:00". */
export const resetText = (l: ClaudeLimit, now: number): string | undefined =>
  l.resetsAt === undefined ? undefined : `resets ${moment(l.resetsAt, now)}`;

export const RESET_TEXT = 'Was reset';

/** "from 14:20" when the numbers are over an hour old. */
export const staleText = (at: number, now: number): string | undefined =>
  now - at > 60 * 60 * 1000 ? `from ${moment(at, now)}` : undefined;

/** "$3.20 of $50.00", or the percentage alone when the amounts are missing. */
export function creditsText(c: ClaudeCredits): string | undefined {
  const money = (cents: number) => {
    const f = new Intl.NumberFormat('en-US', { style: 'currency', currency: c.currency });
    return f.format(cents / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2));
  };
  try {
    if (c.currency && c.used !== undefined)
      return c.limit === undefined
        ? `${money(c.used)} used`
        : `${money(c.used)} of ${money(c.limit)} used`;
  } catch {
    // Not a currency code: fall through to the percentage.
  }
  return c.percent === undefined ? undefined : `${Math.round(c.percent)}% used`;
}
