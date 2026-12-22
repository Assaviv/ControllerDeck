import type { ClaudeLimit, ClaudeUsageValue } from '@controllerdeck/protocol';
import { hasReset } from '../ui/claudeText';

// Which plan limits are worth an alert (09/04): each threshold once per window, also across
// reloads, and a limit that was full and has reset.

/** Strongest first. */
const THRESHOLDS = [95, 80] as const;
export interface LimitAlert {
  limit: ClaudeLimit;
  /** The threshold it reached, or that it was full and has reset. */
  event: (typeof THRESHOLDS)[number] | 'reset';
}

/** What this phone has already reported about a limit. */
interface Reported {
  resetsAt?: number;
  threshold: number;
}

const KEY = 'controllerdeck.claudeLimits';
/** The shortest window is 5 hours: a reset time that moves less than this is the same window. */
const SAME_WINDOW_MS = 30 * 60 * 1000;
/** Reset times are rounded to the minute, so an answer can seem to come just before one. */
const ROUNDING_MS = 60 * 1000;

const idOf = (l: ClaudeLimit) => `${l.kind}\n${l.label ?? ''}`;
const percentOf = (l: ClaudeLimit) => Math.round(l.percent);
const sameWindow = (a: Reported, l: ClaudeLimit) =>
  Math.abs((a.resetsAt ?? 0) - (l.resetsAt ?? 0)) < SAME_WINDOW_MS;

function load(): Map<string, Reported> {
  try {
    return new Map(JSON.parse(localStorage.getItem(KEY) ?? '[]') as [string, Reported][]);
  } catch {
    return new Map();
  }
}

export class LimitWatch {
  /** Limits seen full on this connection, by id. */
  private full = new Map<string, ClaudeLimit>();

  /** The connection is gone, or nobody asks: the next value is a first one. */
  reset(): void {
    this.full.clear();
  }

  /** Alerts for a new value, the strongest first. `now` is the PC's time. */
  next(value: ClaudeUsageValue, now: number): LimitAlert[] {
    if (value.state !== 'ok') {
      this.reset();
      return [];
    }
    const alerts: LimitAlert[] = [];
    const reported = load();
    for (const [id, r] of reported)
      if (r.resetsAt !== undefined && r.resetsAt + SAME_WINDOW_MS < now) reported.delete(id);

    // A kept old value can hold a limit whose window is over: its number says nothing.
    for (const limit of value.limits.filter((l) => !hasReset(l, now))) {
      const id = idOf(limit);
      const before = reported.get(id);
      const known = before && sameWindow(before, limit) ? before.threshold : 0;
      const threshold = THRESHOLDS.find((t) => percentOf(limit) >= t) ?? 0;
      if (threshold > known) {
        alerts.push({ limit, event: threshold as LimitAlert['event'] });
        reported.set(id, { resetsAt: limit.resetsAt, threshold });
      } else if (!threshold && limit.resetsAt === undefined) {
        // Without a reset time, only the falling number shows a new window.
        reported.delete(id);
      }
    }
    alerts.sort((a, b) => Number(b.event) - Number(a.event));
    localStorage.setItem(KEY, JSON.stringify([...reported]));

    const rows = new Map(value.limits.map((l) => [idOf(l), l]));
    for (const [id, was] of this.full) {
      const row = rows.get(id);
      if (row && percentOf(row) >= 100 && was.resetsAt === row.resetsAt) continue;
      this.full.delete(id);
      const over = was.resetsAt !== undefined && was.resetsAt <= value.at + ROUNDING_MS;
      if (over && !(row && percentOf(row) >= 100)) alerts.push({ limit: was, event: 'reset' });
    }
    for (const [id, l] of rows) if (percentOf(l) >= 100 && !hasReset(l, now)) this.full.set(id, l);
    return alerts;
  }
}
