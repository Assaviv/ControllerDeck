import { mkdirSync } from 'node:fs';
import { z } from 'zod';
import { CLAUDE_USAGE_LIMITS as U, type ClaudeUsageValue } from '@controllerdeck/protocol';
import { capture } from '../exec.js';
import { clip } from './claudeDetails.js';
import type { StatusLog, StatusProvider } from './hub.js';

// How much of the Claude plan is used (09/02): asks Claude Code's own `/usage`, which uses no
// tokens. The only file that knows the format of its answer, which is experimental.
// Never log the output or a number from it.

/** Without `disableAllHooks` every call would appear as a session on the phone, and without
 * `--no-session-persistence` in Claude Code's own list. */
export const USAGE_ARGS = [
  '-p',
  '/usage',
  '--output-format',
  'stream-json',
  '--verbose',
  '--setting-sources',
  '',
  '--strict-mcp-config',
  '--no-session-persistence',
  '--settings',
  '{"disableAllHooks":true}',
] as const;
export const AUTH_ARGS = ['auth', 'status', '--json'] as const;

const MINUTE = 60_000;
export const USAGE_TIMEOUT_MS = 20_000;
const MAX_OUTPUT = 1024 * 1024;
/** Between the starts of two calls, whoever asks. */
export const MIN_GAP_MS = MINUTE;
export const ACTIVE_INTERVAL_MS = 5 * MINUTE;
export const IDLE_INTERVAL_MS = 30 * MINUTE;
/** The server needs a moment to count a turn, and to start a new window. */
export const AFTER_TURN_MS = 5000;
export const AFTER_RESET_MS = 10_000;
export const BACKOFF_MS = [5 * MINUTE, 15 * MINUTE, 60 * MINUTE] as const;

// ---------- The answer ----------

const Name = z.string().transform((s) => clip(s.trim(), U.label));
const Scope = z.object({ display_name: Name }).nullish().catch(undefined);
const Amount = z.number().min(0).nullish().catch(undefined);

const Row = z.object({
  kind: z.string().min(1).max(U.word),
  group: z.string().max(U.word).catch(''),
  percent: z.number().min(0),
  resets_at: z.string().nullish().catch(undefined),
  scope: z.object({ model: Scope, surface: Scope }).nullish().catch(undefined),
  severity: z.string().max(U.word).catch('normal'),
  is_active: z.boolean().catch(false),
});

const Report = z.object({
  /** null: the numbers couldn't be fetched, or this account has none. */
  rate_limits: z
    .object({
      /** null: they can't be fetched right now. Empty: the plan has no limits. */
      limits: z.array(z.unknown()).nullable(),
      extra_usage: z
        .object({
          is_enabled: z.boolean(),
          monthly_limit: Amount,
          used_credits: Amount,
          utilization: Amount,
          currency: z.string().min(1).max(U.word).nullish().catch(undefined),
        })
        .nullish()
        .catch(undefined),
    })
    .nullable(),
});

/** What one call told us. `ask-auth`: no numbers, and the sign-in decides what that means. */
type Answer =
  | Omit<Extract<ClaudeUsageValue, { state: 'ok' }>, 'at'>
  | { state: 'signed-out' | 'no-limits' | 'ask-auth' }
  | { state: 'failed'; reason: string };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function resetTime(text: string | null | undefined): number | undefined {
  // Rounded, so that one window keeps one time.
  const at = Math.round(Date.parse(text ?? '') / MINUTE) * MINUTE;
  return at >= 0 ? at : undefined;
}

/** Reads the output of `USAGE_ARGS`: one JSON object per line. */
export function parseUsage(stdout: string): Answer {
  const line = stdout
    .split('\n')
    .filter((l) => l.includes('"usage_report"'))
    .map(parseJson)
    .find((o) => typeof o === 'object' && o !== null && 'usage_report' in o);
  if (!line) {
    // A finished call without a report is an answer; anything else is broken output.
    const finished = stdout.split('\n').some((l) => {
      const r = z.object({ type: z.literal('result') }).safeParse(parseJson(l));
      return r.success;
    });
    return finished ? { state: 'ask-auth' } : { state: 'failed', reason: 'unreadable output' };
  }
  const report = Report.safeParse((line as { usage_report: unknown }).usage_report);
  if (!report.success) return { state: 'failed', reason: 'unknown report format' };
  const rates = report.data.rate_limits;
  if (!rates) return { state: 'ask-auth' };
  if (!rates.limits) return { state: 'failed', reason: 'limits not fetched' };

  const limits = rates.limits.flatMap((raw) => {
    const row = Row.safeParse(raw);
    if (!row.success) return [];
    const { kind, group, percent, resets_at, scope, severity, is_active } = row.data;
    const resetsAt = resetTime(resets_at);
    const label = scope?.model?.display_name || scope?.surface?.display_name;
    return [
      {
        kind,
        group,
        percent,
        ...(resetsAt === undefined ? {} : { resetsAt }),
        ...(label ? { label } : {}),
        severity,
        active: is_active,
      },
    ];
  });
  if (rates.limits.length > 0 && limits.length === 0)
    return { state: 'failed', reason: 'unknown limit format' };

  const x = rates.extra_usage;
  const credits = x?.is_enabled
    ? {
        ...(x.used_credits == null ? {} : { used: x.used_credits }),
        ...(x.monthly_limit == null ? {} : { limit: x.monthly_limit }),
        ...(x.utilization == null ? {} : { percent: x.utilization }),
        ...(x.currency ? { currency: x.currency } : {}),
      }
    : undefined;
  if (limits.length === 0 && !credits) return { state: 'no-limits' };
  return { state: 'ok', limits: limits.slice(0, U.rows), ...(credits ? { credits } : {}) };
}

/** Reads `claude auth status`: only these two fields, never the account. */
export function parseAuth(stdout: string): Answer {
  const auth = z
    .object({ loggedIn: z.boolean(), authMethod: z.string().optional() })
    .safeParse(parseJson(stdout));
  if (!auth.success) return { state: 'failed', reason: 'no report, sign-in unknown' };
  if (!auth.data.loggedIn) return { state: 'signed-out' };
  // Signed in with a plan, but without numbers: an old Claude Code, or they can't be fetched.
  return auth.data.authMethod === 'claude.ai'
    ? { state: 'failed', reason: 'no report' }
    : { state: 'no-limits' };
}

/**
 * The environment for `claude`: without the variables of a Claude Code session the daemon may
 * have been started from, but with those that say how it signs in.
 */
export function usageEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const login = /^CLAUDE_(CONFIG_DIR$|CODE_(OAUTH|USE|SKIP|API_KEY|CLIENT)_)/;
  return {
    ...Object.fromEntries(
      Object.entries(env).filter(([name]) => !name.startsWith('CLAUDE') || login.test(name)),
    ),
    // Otherwise it makes a memory folder for `cwd` under `~/.claude/projects`.
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  };
}

// ---------- When to ask ----------

export interface ClaudeUsageOptions {
  findClaude: () => string | undefined;
  /** An empty folder for the calls, made when needed. Always the same one, so that Claude Code
   * can't collect a new folder per call. */
  cwd: string;
  /** Whether a Claude Code session is busy now. */
  isActive: () => boolean;
  log: StatusLog;
  capture?: typeof capture;
}

/**
 * The `claude.usage` provider. The last value and the times of the calls outlive a
 * subscription, so phones that come and go can't cause more calls.
 */
export class ClaudeUsage {
  private emit: ((value: unknown) => void) | null = null;
  private last?: ClaudeUsageValue;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private readonly shutdown = new AbortController();
  private startedAt = -Infinity;
  private endedAt = -Infinity;
  /** Failed calls in a row. */
  private failures = 0;
  /** The first turn that ended since the last call started. */
  private turnEndedAt?: number;

  constructor(private readonly opts: ClaudeUsageOptions) {}

  provider(): StatusProvider {
    return {
      matches: (key) => key === 'claude.usage',
      start: (_key, emit) => {
        this.emit = emit;
        if (this.last) emit(this.last);
        this.schedule();
      },
      // A call that is running may finish: its answer is there when the phone comes back.
      stop: () => {
        this.emit = null;
        clearTimeout(this.timer);
      },
    };
  }

  /** A session became active, or ended a turn. */
  turn(what: 'active' | 'ended'): void {
    if (what === 'ended') this.turnEndedAt ??= Date.now();
    this.schedule();
  }

  /** Ends a running call, with its children. */
  async close(): Promise<void> {
    this.emit = null;
    clearTimeout(this.timer);
    this.shutdown.abort();
    await this.running;
  }

  private dueAt(): number {
    let due: number;
    if (this.failures > 0) {
      due = this.endedAt + BACKOFF_MS[Math.min(this.failures, BACKOFF_MS.length) - 1]!;
    } else {
      due = this.endedAt + (this.opts.isActive() ? ACTIVE_INTERVAL_MS : IDLE_INTERVAL_MS);
      if (this.turnEndedAt !== undefined) due = Math.min(due, this.turnEndedAt + AFTER_TURN_MS);
      for (const l of this.last?.state === 'ok' ? this.last.limits : []) {
        const reset = (l.resetsAt ?? 0) + AFTER_RESET_MS;
        if (reset > this.startedAt) due = Math.min(due, reset);
      }
    }
    return Math.max(due, this.startedAt + MIN_GAP_MS);
  }

  private schedule(): void {
    clearTimeout(this.timer);
    if (!this.emit || this.running) return;
    // The upper bound is for a PC clock that was set back.
    const wait = Math.min(Math.max(this.dueAt() - Date.now(), 0), BACKOFF_MS.at(-1)!);
    this.timer = setTimeout(() => {
      this.running = this.ask().finally(() => {
        this.running = undefined;
        this.schedule();
      });
    }, wait);
  }

  private async ask(): Promise<void> {
    this.startedAt = Date.now();
    this.turnEndedAt = undefined;
    const answer = await this.call().catch((): Answer => ({
      state: 'failed',
      reason: 'could not start',
    }));
    if (this.shutdown.signal.aborted) return;
    const at = (this.endedAt = Date.now());
    if (answer.state === 'failed') {
      this.failures++;
      this.opts.log.warn({ reason: answer.reason }, 'no Claude plan usage');
      // Old numbers with their time are better than none.
      if (this.last?.state !== 'ok') this.last = { state: 'unavailable', at };
    } else {
      this.failures = 0;
      this.last = { ...answer, at } as ClaudeUsageValue;
    }
    this.emit?.(this.last);
  }

  private async call(): Promise<Answer | { state: 'no-cli' }> {
    const bin = this.opts.findClaude();
    if (!bin) return { state: 'no-cli' };
    mkdirSync(this.opts.cwd, { recursive: true, mode: 0o700 });
    const run = (args: readonly string[]) =>
      (this.opts.capture ?? capture)(bin, args, {
        cwd: this.opts.cwd,
        env: usageEnv(process.env),
        timeoutMs: USAGE_TIMEOUT_MS,
        maxChars: MAX_OUTPUT,
        signal: this.shutdown.signal,
      });
    const usage = await run(USAGE_ARGS);
    if (usage.ended) return { state: 'failed', reason: usage.ended };
    const answer = parseUsage(usage.stdout);
    if (answer.state !== 'ask-auth') return answer;
    const auth = await run(AUTH_ARGS);
    return auth.ended ? { state: 'failed', reason: auth.ended } : parseAuth(auth.stdout);
  }
}
