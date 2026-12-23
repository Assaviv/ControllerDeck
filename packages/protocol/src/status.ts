import { z } from 'zod';
import type { Config } from './config.js';
import { allTiles } from './folders.js';

// Live PC state for status tiles (05/02). The deck subscribes by key; the daemon runs a
// key's provider only while at least one socket is subscribed, and pushes `state.patch`.
//
// `clock` and `window.active` are deck-local sources (the phone's own clock, the existing
// `context` message): they are tile sources, never subscribed keys.

/** Keys a socket can subscribe to. `git:<abs dir>` is accepted only for a folder that a
 * status tile in the current config names (see `gitDirsInConfig`). */
export const FIXED_STATE_KEYS = [
  'sys.cpu',
  'sys.mem',
  'media.nowPlaying',
  'volume',
  'claude',
  'system.brightness',
  'media.position',
  'claude.usage',
] as const;
export type FixedStateKey = (typeof FIXED_STATE_KEYS)[number];

/** An absolute folder: no NUL, no `..` segments, no trailing slash (except `/` itself). */
export const AbsDir = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^\/[^\0]*$/, 'Must be an absolute folder path')
  .refine((p) => !p.split('/').includes('..'), 'No ".." in the path')
  .refine((p) => p === '/' || !p.endsWith('/'), 'No trailing slash');

export const GIT_PREFIX = 'git:';
export const gitKey = (dir: string) => `${GIT_PREFIX}${dir}`;

export const StateKey = z.union([
  z.enum(FIXED_STATE_KEYS),
  z
    .string()
    .startsWith(GIT_PREFIX)
    .refine((k) => AbsDir.safeParse(k.slice(GIT_PREFIX.length)).success, 'Bad git folder'),
]);
export type StateKey = z.infer<typeof StateKey>;

// ---------- Values (one schema per key kind) ----------

export const CpuValue = z.strictObject({ percent: z.number().min(0).max(100) });
export const MemValue = z.strictObject({
  usedBytes: z.number().int().min(0),
  totalBytes: z.number().int().min(0),
});
/** null = no media player running. */
export const NowPlayingValue = z
  .strictObject({
    status: z.enum(['playing', 'paused', 'stopped']),
    title: z.string().max(512),
    artist: z.string().max(512),
    /** Player name as playerctl reports it ("spotify", "firefox"). */
    player: z.string().max(128),
  })
  .nullable();
export const VolumeValue = z.strictObject({
  percent: z.number().int().min(0).max(150),
  muted: z.boolean(),
});
/** Screen backlight (05/04). null = no backlight (a desktop monitor) or brightnessctl missing. */
export const BrightnessValue = z
  .strictObject({ percent: z.number().int().min(0).max(100) })
  .nullable();
/** Playback position (05/04). null = no player; `lengthSec` 0 = unknown length (a stream). */
export const MediaPositionValue = z
  .strictObject({
    positionSec: z.number().min(0),
    lengthSec: z.number().min(0),
  })
  .nullable();
/** `error` instead of status when the folder isn't a git repo or git failed. */
export const GitValue = z.union([
  z.strictObject({
    /** null when HEAD is detached. */
    branch: z.string().max(256).nullable(),
    ahead: z.number().int().min(0),
    behind: z.number().int().min(0),
    /** Changed + untracked entries; dirty = changed > 0. */
    changed: z.number().int().min(0),
  }),
  z.strictObject({ error: z.string().max(200) }),
]);

/** `background`: the turn ended, but Claude's own work goes on, such as a subagent ("done" comes
 * later). `idle`: stopped by the user (Esc). `error`: the turn ended on an API error. */
export const CLAUDE_STATES = [
  'working',
  'needs-input',
  'background',
  'done',
  'idle',
  'error',
] as const;
export type ClaudeState = (typeof CLAUDE_STATES)[number];
/** Most sessions the daemon keeps (the oldest is dropped). */
export const MAX_CLAUDE_SESSIONS = 8;

/** Caps for what a needs-input popup shows (the daemon clips to these with "…"). */
export const CLAUDE_DETAIL_LIMITS = {
  tool: 128,
  /** The command, file path, URL… of a permission request. */
  summary: 1000,
  description: 500,
  questions: 4,
  options: 6,
  header: 64,
  question: 500,
  label: 200,
  optionDescription: 500,
} as const;
const L = CLAUDE_DETAIL_LIMITS;

/**
 * What Claude is waiting on, for the popup behind a needs-input tile. Only what is shown is
 * kept: a tool's name and one line about it (a Bash command, a file path, a URL), never file
 * contents; or the questions of `AskUserQuestion` with their options. Read-only: the user
 * answers on the PC.
 */
export const ClaudeDetail = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('permission'),
    tool: z.string().min(1).max(L.tool),
    summary: z.string().max(L.summary).optional(),
    description: z.string().max(L.description).optional(),
  }),
  z.strictObject({
    kind: z.literal('question'),
    questions: z
      .array(
        z.strictObject({
          header: z.string().max(L.header).optional(),
          question: z.string().max(L.question),
          multiSelect: z.boolean(),
          options: z
            .array(
              z.strictObject({
                label: z.string().max(L.label),
                description: z.string().max(L.optionDescription).optional(),
              }),
            )
            .max(L.options),
        }),
      )
      .min(1)
      .max(L.questions),
  }),
]);
export type ClaudeDetail = z.infer<typeof ClaudeDetail>;

/** Caps for a session's details (09/01); the daemon clips to them. */
export const CLAUDE_SESSION_LIMITS = {
  id: 256,
  /** A subagent's or background task's type. */
  type: 128,
  /** A session's name. */
  title: 120,
  /** A description or the activity line. */
  text: 200,
  model: 128,
  /** Effort, mode, error type. */
  word: 64,
  runningSubagents: 16,
  doneSubagents: 8,
  tasks: 16,
} as const;
const S = CLAUDE_SESSION_LIMITS;
const Count = z.number().int().min(0);
/** Epoch ms on the PC's clock. */
const Time = z.number().int().min(0);

export const ClaudeSubagent = z.strictObject({
  id: z.string().min(1).max(S.id),
  type: z.string().min(1).max(S.type),
  description: z.string().max(S.text).optional(),
  state: z.enum(['running', 'done']),
  startedAt: Time,
  endedAt: Time.optional(),
  /** Running, but not heard from in 30 minutes: "no news". */
  quiet: z.literal(true).optional(),
});

/** Every part is optional: `tokens` without `window` means no percentage. */
export const ClaudeContext = z.strictObject({
  /** Size of the main conversation at Claude's last answer. */
  tokens: Count.optional(),
  /** The model's context window. */
  window: Count.optional(),
  /** `done`: compacted, and the new size isn't known until the next answer. */
  compaction: z.enum(['running', 'done']).optional(),
});

/** What the main conversation used, one count per answer; subagents are not in it. */
export const ClaudeTokens = z.strictObject({
  input: Count,
  output: Count,
  cacheRead: Count,
  cacheWrite: Count,
  /** Set when the start of the session wasn't counted: the total begins here. */
  since: Time.optional(),
  /** Claude Code's own estimate, only while nothing was used after it was written. */
  costUsd: z.number().min(0).optional(),
});

/** One Claude Code session, as its hooks last reported it (05/03). Details (09/01) are
 * optional: a source that is missing or broken leaves its field out. */
export const ClaudeSession = z.strictObject({
  sessionId: z.string().min(1).max(128),
  state: z.enum(CLAUDE_STATES),
  /** Basename of the session's working folder ("" if Claude Code sent none). */
  project: z.string().max(256),
  /** The notification text for needs-input; "" otherwise. */
  message: z.string().max(500),
  /** When its last hook arrived (epoch ms), also one that didn't change the state. */
  at: z.number().int().min(0),
  /** Its name: given by the user, else by Claude, else its project ("Deck", "Deck 2"). The
   * list of all sessions (09/06) uses this and the next three. */
  title: z.string().min(1).max(S.title).optional(),
  /** When the daemon first heard of it. */
  startedAt: Time.optional(),
  /** When `state` began. */
  since: Time.optional(),
  /** Working, but not heard from in 30 minutes: "no news". */
  quiet: z.literal(true).optional(),
  /** What Claude is asking, only while needs-input (and only when a hook told us). */
  detail: ClaudeDetail.optional(),
  /** Running ones and the last few finished, oldest first. */
  subagents: z
    .array(ClaudeSubagent)
    .max(S.runningSubagents + S.doneSubagents)
    .optional(),
  context: ClaudeContext.optional(),
  /** The last tool Claude started in this turn. Never a command or a path. */
  activity: z
    .strictObject({
      tool: z.string().min(1).max(S.type),
      text: z.string().min(1).max(S.text),
      since: Time,
    })
    .optional(),
  /** When the user sent the prompt Claude is working on. */
  turnStartedAt: Time.optional(),
  /** A readable name ("Opus 5.6"), or the model's id when it isn't recognised. */
  model: z.string().min(1).max(S.model).optional(),
  effort: z.string().min(1).max(S.word).optional(),
  /** Claude Code's permission mode, as its hooks name it ("default", "plan", …). */
  mode: z.string().min(1).max(S.word).optional(),
  /** What was still running or scheduled when the last turn (or a subagent) ended. */
  background: z
    .strictObject({
      tasks: z
        .array(
          z.strictObject({
            type: z.string().min(1).max(S.type),
            description: z.string().max(S.text).optional(),
          }),
        )
        .max(S.tasks),
      nextWakeupAt: Time.optional(),
    })
    .optional(),
  tokens: ClaudeTokens.optional(),
  /** Why the turn failed (`rate_limit`, `server_error`, …), only in state `error`. */
  error: z.string().min(1).max(S.word).optional(),
});
/** Pushed by Claude Code hooks (`POST /hooks/claude`), not polled. The session whose state
 * was reported last comes first; one that has only started comes last. */
export const ClaudeValue = z.strictObject({
  sessions: z.array(ClaudeSession).max(MAX_CLAUDE_SESSIONS),
});

/** Caps for the plan usage (09/02); the daemon clips to them. */
export const CLAUDE_USAGE_LIMITS = { word: 64, label: 128, rows: 16 } as const;
const U = CLAUDE_USAGE_LIMITS;

/** One plan limit, as Claude Code reports it. The plan decides which ones exist. */
export const ClaudeLimit = z.strictObject({
  /** `session` = 5 hours, `weekly_all` = week. Others can appear at any time, and several rows
   * can share a kind (one per model): `kind` + `label` tell them apart. */
  kind: z.string().min(1).max(U.word),
  group: z.string().max(U.word),
  /** Share used. 100 = full; not capped, so clamp it for a bar. */
  percent: z.number().min(0),
  /** Epoch ms, rounded to the minute. Missing when the report has no reset time. */
  resetsAt: Time.optional(),
  /** What the row is for (a model's name), when it isn't the whole plan. */
  label: z.string().min(1).max(U.label).optional(),
  /** Claude Code's own reading: `normal`, `warning`, `critical`, or a new word. */
  severity: z.string().max(U.word),
  /** The row Claude Code itself would show if it could show only one. */
  active: z.boolean(),
});

/** Usage credits, only while they are switched on. Amounts are in the currency's smallest unit
 * (cents for USD). */
export const ClaudeCredits = z.strictObject({
  used: z.number().min(0).optional(),
  limit: z.number().min(0).optional(),
  percent: z.number().min(0).optional(),
  currency: z.string().min(1).max(U.word).optional(),
});

/**
 * How much of the Claude plan is used (09/02). `at` = when the PC got this answer. When asking
 * fails, the last `ok` value stays, with its old `at`.
 */
export const ClaudeUsageValue = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('ok'),
    at: Time,
    /** In Claude Code's order. Empty only when there are `credits`. */
    limits: z.array(ClaudeLimit).max(U.rows),
    credits: ClaudeCredits.optional(),
  }),
  z.strictObject({
    /** `no-limits`: an account without a plan (API key). `unavailable`: no answer that could be
     * read, and none before it. `no-cli`: only the VS Code extension is installed, or nothing. */
    state: z.enum(['signed-out', 'no-limits', 'unavailable', 'no-cli']),
    at: Time,
  }),
]);

export type CpuValue = z.infer<typeof CpuValue>;
export type MemValue = z.infer<typeof MemValue>;
export type NowPlayingValue = z.infer<typeof NowPlayingValue>;
export type VolumeValue = z.infer<typeof VolumeValue>;
export type BrightnessValue = z.infer<typeof BrightnessValue>;
export type MediaPositionValue = z.infer<typeof MediaPositionValue>;
export type GitValue = z.infer<typeof GitValue>;
export type ClaudeSubagent = z.infer<typeof ClaudeSubagent>;
export type ClaudeContext = z.infer<typeof ClaudeContext>;
export type ClaudeTokens = z.infer<typeof ClaudeTokens>;
export type ClaudeSession = z.infer<typeof ClaudeSession>;
export type ClaudeValue = z.infer<typeof ClaudeValue>;
export type ClaudeLimit = z.infer<typeof ClaudeLimit>;
export type ClaudeCredits = z.infer<typeof ClaudeCredits>;
export type ClaudeUsageValue = z.infer<typeof ClaudeUsageValue>;

/** The value schema for a key (git keys share one). */
export function stateValueSchema(key: StateKey): z.ZodType {
  switch (key) {
    case 'sys.cpu':
      return CpuValue;
    case 'sys.mem':
      return MemValue;
    case 'media.nowPlaying':
      return NowPlayingValue;
    case 'volume':
      return VolumeValue;
    case 'claude':
      return ClaudeValue;
    case 'system.brightness':
      return BrightnessValue;
    case 'media.position':
      return MediaPositionValue;
    case 'claude.usage':
      return ClaudeUsageValue;
    default:
      return GitValue;
  }
}

// ---------- Messages ----------

const keys = z.array(StateKey).min(1).max(32);

/** C→S: start receiving these keys (a repeat subscribe of the same key is a no-op). */
export const StateSubscribe = z.strictObject({ type: z.literal('state.subscribe'), keys });
/** C→S: stop receiving these keys. Closing the socket unsubscribes everything. */
export const StateUnsubscribe = z.strictObject({ type: z.literal('state.unsubscribe'), keys });
/**
 * S→C: the key's latest value. Sent right after a subscribe when a value is known, then on
 * every change (unchanged values are not re-sent). `value` matches `stateValueSchema(key)`.
 */
export const StatePatch = z.strictObject({
  type: z.literal('state.patch'),
  key: StateKey,
  value: z.unknown(),
  /** The PC's clock when this was sent (epoch ms): running times count from it (09/03). */
  at: Time.optional(),
});

export type StateSubscribe = z.infer<typeof StateSubscribe>;
export type StateUnsubscribe = z.infer<typeof StateUnsubscribe>;
export type StatePatch = z.infer<typeof StatePatch>;

// ---------- Status tile props ----------

export const STATUS_SOURCES = [
  'clock',
  'sys.cpu',
  'sys.mem',
  'media.nowPlaying',
  'volume',
  'git',
  'window.active',
  'claude',
  'claude.context',
  'claude.usage',
  'claude.agents',
  'claude.activity',
  'claude.tokens',
] as const;
export type StatusSource = (typeof STATUS_SOURCES)[number];

export const STATUS_FORMATS = ['text', 'big-number', 'bar'] as const;
export type StatusFormat = (typeof STATUS_FORMATS)[number];

/** Sources about one Claude Code session (09/03). They read the `claude` key. */
export const CLAUDE_SESSION_SOURCES = [
  'claude.context',
  'claude.agents',
  'claude.activity',
  'claude.tokens',
] as const satisfies readonly StatusSource[];
export const isClaudeSessionSource = (
  s: StatusSource,
): s is (typeof CLAUDE_SESSION_SOURCES)[number] =>
  (CLAUDE_SESSION_SOURCES as readonly string[]).includes(s);

/** Which plan limit a usage tile shows; `tightest`: the one Claude Code marks as active. */
export const USAGE_LIMITS = ['5h', 'week', 'tightest'] as const;
export type UsageLimit = (typeof USAGE_LIMITS)[number];

/** `Tile.props` of a `status` tile. Label, icon, colour and the optional tap action are the
 * tile's shared fields. `repo` is required for (and only allowed with) source `git`. */
export const StatusProps = z
  .strictObject({
    source: z.enum(STATUS_SOURCES),
    format: z.enum(STATUS_FORMATS).default('text'),
    repo: AbsDir.optional(),
    /** The project whose session a Claude session source shows; absent = the newest one. */
    project: z.string().min(1).max(256).optional(),
    /** Only for `claude.usage`; absent = the week. */
    limit: z.enum(USAGE_LIMITS).optional(),
  })
  .refine((p) => (p.source === 'git') === (p.repo !== undefined), {
    message: 'A git tile needs a repo folder (and only a git tile has one)',
    path: ['repo'],
  })
  .refine((p) => p.project === undefined || isClaudeSessionSource(p.source), {
    message: 'Only a tile about one Claude session has a project',
    path: ['project'],
  })
  .refine((p) => p.limit === undefined || p.source === 'claude.usage', {
    message: 'Only a Claude usage tile has a limit',
    path: ['limit'],
  });
export type StatusProps = z.infer<typeof StatusProps>;

/** The state key a status tile needs from the PC, or null for deck-local sources. */
export function stateKeyOf(p: StatusProps): StateKey | null {
  if (p.source === 'clock' || p.source === 'window.active') return null;
  if (p.source === 'git') return p.repo ? gitKey(p.repo) : null;
  if (isClaudeSessionSource(p.source)) return 'claude';
  return p.source;
}

/** Git folders named by status tiles anywhere in a config (folders included): the only git
 * keys a socket may subscribe to. */
export function gitDirsInConfig(config: Pick<Config, 'profiles'>): Set<string> {
  const dirs = new Set<string>();
  for (const tile of allTiles(config)) {
    if (tile.type !== 'status') continue;
    const p = StatusProps.safeParse(tile.props);
    if (p.success && p.data.repo) dirs.add(p.data.repo);
  }
  return dirs;
}
