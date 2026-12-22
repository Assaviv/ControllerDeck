import { basename } from 'node:path';
import { CLAUDE_SESSION_LIMITS as S } from '@controllerdeck/protocol';

// Turns parts of Claude Code's hook JSON into what the deck may show (09/01). Everything is
// read defensively: an odd shape gives nothing, never an error.

export const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export type Input = Record<string, unknown>;
export const isObj = (v: unknown): v is Input =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
/** A trimmed, clipped string field, or undefined when missing, empty or not a string. */
export const text = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t ? clip(t, max) : undefined;
};

const host = (url: unknown): string | undefined => {
  try {
    return new URL(String(url)).hostname || undefined;
  } catch {
    return undefined;
  }
};

/**
 * What Claude is doing, in one line: never a command, a folder or a search on the web. An
 * unknown tool gives its name alone.
 */
export function activityText(tool: string, input: Input): string {
  const file = (verb: string) => {
    const path = text(input.file_path, 4096) ?? text(input.notebook_path, 4096);
    return `${verb} ${path ? basename(path) : 'a file'}`;
  };
  const line = () => {
    switch (tool) {
      case 'Bash':
      case 'PowerShell': {
        const description = text(input.description, S.text);
        return description ? `Running: ${description}` : 'Running a command';
      }
      case 'Write':
        return file('Writing');
      case 'Edit':
      case 'MultiEdit':
      case 'NotebookEdit':
        return file('Editing');
      case 'Read':
        return file('Reading');
      case 'WebSearch':
        return 'Searching the web';
      case 'WebFetch':
        return `Reading ${host(input.url) ?? 'a web page'}`;
      case 'Glob':
      case 'Grep': {
        const pattern = text(input.pattern, S.text);
        return pattern ? `Searching for ${pattern}` : 'Searching the files';
      }
      case 'Agent':
      case 'Task': {
        const description = text(input.description, S.text);
        return description ? `Starting a subagent: ${description}` : 'Starting a subagent';
      }
      case 'AskUserQuestion':
        return 'Asking a question';
      default:
        return `Using ${tool}`;
    }
  };
  return clip(line(), S.text);
}

/** "Opus 5.6" from `claude-opus-5-6`; an id of another form is shown as it is. */
export function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/.exec(id);
  if (!m) return clip(id, S.model);
  const [, family, major, minor, long] = m;
  const version = minor ? `${major}.${minor}` : major;
  return `${family![0]!.toUpperCase()}${family!.slice(1)} ${version}${long ? ' (1M)' : ''}`;
}

export interface BackgroundTask {
  id?: string;
  type: string;
  description?: string;
}

/** `background_tasks` of a Stop / SubagentStop; undefined when Claude Code sent no list. */
export function backgroundTasks(raw: unknown): BackgroundTask[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.filter(isObj).flatMap((t) => {
    const type = text(t.type, S.type);
    if (!type) return [];
    const id = text(t.id, S.id);
    const description = text(t.description, S.text);
    // Without a description of its own a shell task may repeat its command there, maybe cut.
    const isCommand =
      typeof t.command === 'string' &&
      description !== undefined &&
      t.command.trim().startsWith(description.slice(0, 40));
    return [{ type, ...(id ? { id } : {}), ...(description && !isCommand ? { description } : {}) }];
  });
}

/** The values of one cron field, or undefined when it isn't one. */
function cronField(field: string, min: number, max: number): Set<number> | undefined {
  const out = new Set<number>();
  for (const part of field.split(',')) {
    const m = /^(?:\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(part);
    if (!m) return undefined;
    const from = m[1] === undefined ? min : Number(m[1]);
    // "5/10" means from 5 to the end.
    const to = m[2] !== undefined ? Number(m[2]) : m[1] === undefined || m[3] ? max : from;
    const step = m[3] === undefined ? 1 : Number(m[3]);
    if (from < min || to > max || from > to || step < 1) return undefined;
    for (let n = from; n <= to; n += step) out.add(n);
  }
  return out;
}

/** When a 5-field cron expression (local time) next fires after `after`, within a year. */
export function nextCronTime(schedule: string, after: number): number | undefined {
  const f = schedule.trim().split(/\s+/);
  if (f.length !== 5) return undefined;
  const minutes = cronField(f[0]!, 0, 59);
  const hours = cronField(f[1]!, 0, 23);
  const days = cronField(f[2]!, 1, 31);
  const months = cronField(f[3]!, 1, 12);
  const weekdays = cronField(f[4]!, 0, 7);
  if (!minutes || !hours || !days || !months || !weekdays) return undefined;
  if (weekdays.has(7)) weekdays.add(0);
  const start = new Date(after);
  for (let i = 0; i <= 366; i++) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    if (!months.has(day.getMonth() + 1)) continue;
    const byDate = days.has(day.getDate());
    const byWeekday = weekdays.has(day.getDay());
    // As cron does: with both fields set, either one is enough.
    if (f[2] !== '*' && f[4] !== '*' ? !byDate && !byWeekday : !byDate || !byWeekday) continue;
    for (const h of [...hours].sort((a, b) => a - b))
      for (const m of [...minutes].sort((a, b) => a - b)) {
        const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
        if (at > after) return at;
      }
  }
  return undefined;
}

/** The first of the `session_crons` to fire, if any. Their prompts are not kept. */
export function nextWakeup(raw: unknown, now: number): number | undefined {
  const times = (Array.isArray(raw) ? raw : [])
    .filter(isObj)
    .map((c) => (typeof c.schedule === 'string' ? nextCronTime(c.schedule, now) : undefined))
    .filter((t) => t !== undefined);
  return times.length ? Math.min(...times) : undefined;
}
