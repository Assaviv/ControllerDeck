import { basename } from 'node:path';
import { z } from 'zod';
import {
  CLAUDE_DETAIL_LIMITS as L,
  MAX_CLAUDE_SESSIONS,
  type ClaudeDetail,
  CLAUDE_SESSION_LIMITS as S,
  type ClaudeSession,
  type ClaudeState,
  type ClaudeSubagent,
  type ClaudeValue,
  type StateKey,
} from '@controllerdeck/protocol';
import {
  activityText,
  backgroundTasks,
  clip,
  isObj,
  modelName,
  nextWakeup,
  text,
  type BackgroundTask,
  type Input,
} from './claudeDetails.js';
import { isForgotten, isQuiet, keepMost, titleText } from './claudeList.js';
import { claudeProjectsDir, TranscriptReader } from './claudeTranscript.js';
import type { StatusProvider } from './hub.js';

// Claude Code status (05/03, details 09/01). Unlike the polled providers this one is pushed: Claude Code's
// hooks POST to `/hooks/claude`, which calls `ClaudeStatus.handle`. The sessions are kept
// whether or not anyone is subscribed, so a deck that subscribes later sees the latest state.

/** A running subagent not heard from in this long is "no news", and later dropped. */
export const SUBAGENT_QUIET_MS = 30 * 60 * 1000;
export const SUBAGENT_DROP_MS = 2 * 60 * 60 * 1000;
/** A session that says it works, but was not heard from in this long, no longer counts as active. */
export const ACTIVE_TTL_MS = 60 * 60 * 1000;
/** Changes other than a session's state reach the phone at most this often. */
export const EMIT_INTERVAL_MS = 500;
/** A session's transcript is read at most this often. */
export const TRANSCRIPT_INTERVAL_MS = 2000;

/** A field that only adds a detail: a wrong type drops the field, not the event. */
const extra = (max: number) => z.string().max(max).optional().catch(undefined);

/**
 * The hook JSON Claude Code writes to the hook's stdin. Only the fields we use are checked;
 * the rest (`prompt`, `last_assistant_message`, …) are ignored and never stored.
 */
export const ClaudeHookBody = z.looseObject({
  hook_event_name: z.string().max(64),
  session_id: z.string().min(1).max(128),
  cwd: z.string().max(4096).optional(),
  message: z.string().max(10_000).optional(),
  notification_type: z.string().max(64).optional(),
  // PermissionRequest / PreToolUse. Any shape: read defensively by `detailFor`, so an odd
  // tool input never turns into a 400 (and never into stored file contents).
  tool_name: z.unknown().optional(),
  tool_input: z.unknown().optional(),
  // Details (09/01). `agent_id` is strict: without it the event would count as the main
  // conversation's.
  agent_id: z.string().max(S.id).optional(),
  agent_type: extra(1000),
  transcript_path: extra(4096),
  permission_mode: extra(S.word),
  model: extra(1000),
  to_model: extra(1000),
  source: extra(64),
  tool_use_id: extra(256),
  effort: z.unknown().optional(),
  context_window: z.unknown().optional(),
  tool_response: z.unknown().optional(),
  background_tasks: z.unknown().optional(),
  session_crons: z.unknown().optional(),
  session_title: z.unknown().optional(),
  error: z.unknown().optional(),
});
export type ClaudeHookBody = z.infer<typeof ClaudeHookBody>;

const EVENT_STATE: Record<string, ClaudeState> = {
  UserPromptSubmit: 'working',
  StopFailure: 'error',
  // Esc (or a denied permission) ends the turn without a Stop.
  Interrupt: 'idle',
};

/** Notifications that are a question for the user. Missing type = older Claude Code. */
const ASKS = new Set([
  'permission_prompt',
  'elicitation_dialog',
  'elicitation_url_dialog',
  'agent_needs_input',
]);

/**
 * The state a hook event means, or null for events (and notifications) we don't track.
 * `prev` is the session's current state, if any.
 */
export function stateForEvent(body: ClaudeHookBody, prev?: ClaudeState): ClaudeState | null {
  // Fires as the permission dialog opens (the permission_prompt Notification only follows
  // after ~6 s), with the tool and its input.
  if (body.hook_event_name === 'PermissionRequest') return 'needs-input';
  if (body.hook_event_name === 'PreToolUse') {
    // Its questions are shown to the user right away.
    if (body.tool_name === 'AskUserQuestion') return 'needs-input';
    // A tool call without a new prompt: a background task or a scheduled wake-up woke Claude.
    // It doesn't answer an open question: tool calls can run next to one that waits.
    return typeof body.tool_name === 'string' && prev !== 'working' && prev !== 'needs-input'
      ? 'working'
      : null;
  }
  if (body.hook_event_name === 'Stop')
    return backgroundTasks(body.background_tasks)?.some((t) => !MAY_RUN_ON.has(t.type))
      ? 'background'
      : 'done';
  if (body.hook_event_name === 'Notification') {
    const type = body.notification_type;
    if (type === undefined || ASKS.has(type)) return 'needs-input';
    // ~60 s with no prompt typed: the turn is over, so "Working" and "Needs input" are stale.
    if (type === 'idle_prompt') return prev === 'working' || prev === 'needs-input' ? 'idle' : null;
    return null;
  }
  // A tool finished: if it was waiting on the user (a permission prompt, a question), the
  // user has answered and Claude is back at work. Otherwise nothing changes.
  if (body.hook_event_name === 'PostToolUse' || body.hook_event_name === 'PostToolUseFailure')
    return prev === 'needs-input' ? 'working' : null;
  return EVENT_STATE[body.hook_event_name] ?? null;
}

const firstText = (input: Input, keys: string[], max: number) =>
  keys.map((k) => text(input[k], max)).find((t) => t !== undefined);

/** The one line a permission popup shows for a tool: never a file's contents or an edit. */
function permissionSummary(tool: string, input: Input): string | undefined {
  switch (tool) {
    case 'Bash':
      return text(input.command, L.summary);
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'Read':
    case 'NotebookEdit':
      return firstText(input, ['file_path', 'notebook_path'], L.summary);
    case 'WebFetch':
      return text(input.url, L.summary);
    case 'WebSearch':
      return text(input.query, L.summary);
    case 'Glob':
    case 'Grep': {
      const pattern = text(input.pattern, L.summary);
      const path = text(input.path, L.summary);
      return pattern && path ? clip(`${pattern} in ${path}`, L.summary) : pattern;
    }
    case 'Agent':
    case 'Task':
      return text(input.description, L.summary);
    default:
      // MCP and other tools: the first field that reads like a target, nothing else.
      return firstText(
        input,
        ['command', 'file_path', 'path', 'url', 'query', 'pattern'],
        L.summary,
      );
  }
}

function questions(input: Input): Extract<ClaudeDetail, { kind: 'question' }>['questions'] {
  const raw = Array.isArray(input.questions) ? input.questions : [];
  return raw
    .filter(isObj)
    .map((q) => {
      const header = text(q.header, L.header);
      const options = (Array.isArray(q.options) ? q.options : []).filter(isObj).flatMap((o) => {
        const label = text(o.label, L.label);
        const description = text(o.description, L.optionDescription);
        if (!label) return [];
        return [description ? { label, description } : { label }];
      });
      return {
        ...(header ? { header } : {}),
        question: text(q.question, L.question) ?? '',
        multiSelect: q.multiSelect === true,
        options: options.slice(0, L.options),
      };
    })
    .filter((q) => q.question || q.options.length > 0)
    .slice(0, L.questions);
}

/** What a PermissionRequest / AskUserQuestion is asking, for the deck's popup. */
export function detailFor(body: ClaudeHookBody): ClaudeDetail | undefined {
  const tool = text(body.tool_name, L.tool);
  if (!tool) return undefined;
  const input = isObj(body.tool_input) ? body.tool_input : {};
  if (tool === 'AskUserQuestion') {
    const qs = questions(input);
    return qs.length ? { kind: 'question', questions: qs } : undefined;
  }
  const summary = permissionSummary(tool, input);
  const description = tool === 'Bash' ? text(input.description, L.description) : undefined;
  return {
    kind: 'permission',
    tool,
    ...(summary ? { summary } : {}),
    ...(description ? { description } : {}),
  };
}

/** The tile's message line when the hook sent none (PermissionRequest, PreToolUse). */
function messageFor(detail: ClaudeDetail | undefined, agent?: string): string {
  const who = agent ? `Claude (${agent})` : 'Claude';
  if (!detail) return agent ? `${who} needs your input` : '';
  if (detail.kind === 'permission') return `${who} needs your permission to use ${detail.tool}`;
  return detail.questions[0]!.question || 'Claude has a question';
}

/** What a session is asking the user; `message` is the tile's line. */
interface Ask {
  message: string;
  detail?: ClaudeDetail;
}

interface Subagent extends Omit<ClaudeSubagent, 'quiet'> {
  heardAt: number;
}

/** Everything known about one session. The phone gets a `ClaudeSession` made from it. */
interface Session {
  id: string;
  project: string;
  /** The main conversation's own state; an open request of a subagent goes over it. */
  main: { state: ClaudeState } & Ask;
  /** Permission requests by agent id. A closed one stays, with the time it was closed. */
  asks: Map<string, { sent: number; open?: Ask }>;
  /** The state the phone shows (`main`, or an open request), and since when. */
  state: ClaudeState;
  since: number;
  startedAt: number;
  /** The last event, whatever it was about. */
  heardAt: number;
  /** The name the user gave it. */
  givenTitle?: string;
  /** The last title Claude wrote for it. */
  aiTitle?: string;
  /** Without a title: which one of its project it is. Kept while others come and go. */
  nth?: { project: string; n: number };
  /** When the hook of the main conversation's last event started. */
  sentAt: number;
  subagents: Map<string, Subagent>;
  /** `Agent` calls whose subagent hasn't started yet: only the call has the description. */
  calls: { useId?: string; type: string; description?: string; sent: number }[];
  activity?: ClaudeSession['activity'];
  turnStartedAt?: number;
  /** The id, as Claude Code sends it. */
  model?: string;
  effort?: string;
  mode?: string;
  window?: number;
  background?: { tasks: BackgroundTask[]; nextWakeupAt?: number };
  error?: string;
  compacting?: boolean;
  compactedAt?: number;
  transcript?: TranscriptReader;
  readAt: number;
  /** A read is waiting or running; `again` = one more after it. */
  reading?: 'waiting' | 'running';
  again?: boolean;
}

/**
 * Background tasks that don't keep a session from being done: a dev server or a watcher runs
 * for as long as the user wants it. A build looks the same; Claude goes on by itself after it.
 */
const MAY_RUN_ON = new Set(['shell', 'monitor']);

/** Task types that never run a subagent. Next to only these, none is running. */
export const NO_SUBAGENT = new Set(['shell', 'monitor', 'cloud session', 'MCP task']);

/** The type an `Agent` call gets when it names none. */
const DEFAULT_AGENT = 'general-purpose';
/** Claude Code reports no start or end for this one to a user's hooks. */
const UNREPORTED_AGENT = 'web-fetch';

export interface ClaudeStatusOptions {
  /** Claude Code's `projects` folder: transcripts are read only in there. */
  projectsDir?: string;
}

export class ClaudeStatus {
  private sessions: Session[] = [];
  /** Sessions that just ended, by id, with the time: an async event may still arrive. */
  private readonly ended = new Map<string, number>();
  private emit: ((value: unknown) => void) | null = null;
  private emittedAt = 0;
  /** The states in the last emitted value. */
  private emittedStates = '';
  private emitTimer?: NodeJS.Timeout;
  private tick?: NodeJS.Timeout;
  /** Called after each event of a main conversation that ended its turn or made it active (09/02). */
  onTurn?: (what: 'active' | 'ended') => void;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly opts: ClaudeStatusOptions = {},
  ) {}

  value(): ClaudeValue {
    const now = this.now();
    return { sessions: this.sessions.map((s) => toProtocol(s, now)) };
  }

  /** Whether any session is in the middle of something. */
  isActive(): boolean {
    const now = this.now();
    return this.sessions.some((s) => isActive(s.main.state) && now - s.heardAt < ACTIVE_TTL_MS);
  }

  /**
   * Applies one hook event. `sent` is when the hook started (its arrival when unknown).
   * Returns false when nothing we track changed.
   */
  handle(body: ClaudeHookBody, sent = Infinity): boolean {
    const now = this.now();
    sent = Math.min(sent, now);
    const before = this.fingerprint();
    if (body.hook_event_name === 'SessionEnd') {
      this.ended.delete(body.session_id);
      this.ended.set(body.session_id, sent);
      for (const id of [...this.ended.keys()].slice(0, -MAX_CLAUDE_SESSIONS)) this.ended.delete(id);
      this.sessions = this.sessions.filter((s) => s.id !== body.session_id);
    } else if (sent > (this.ended.get(body.session_id) ?? -1)) {
      if (body.agent_id) this.fromSubagent(body, body.agent_id, sent, now);
      else this.fromMain(body, sent, now);
      const s = this.find(body.session_id);
      if (s) this.settle(s, now);
      this.sweep();
      this.sessions = keepMost(this.sessions, MAX_CLAUDE_SESSIONS, now);
    }
    if (this.fingerprint() === before) return false;
    this.publish();
    return true;
  }

  /** What the phone sees, without `at`: that moves with every event, and alone it isn't news. */
  private fingerprint(): string {
    return JSON.stringify(this.value(), (key, v: unknown) => (key === 'at' ? undefined : v));
  }

  /** Forgets sessions that have been silent for too long. */
  private sweep(): void {
    const now = this.now();
    this.sessions = this.sessions.filter((s) => !isForgotten(s, now));
  }

  /** Brings what follows from an event up to date: the shown state's clock, and the name. */
  private settle(s: Session, now: number): void {
    const state = shownState(s);
    if (state !== s.state) {
      s.state = state;
      s.since = now;
    }
    if (s.nth?.project === s.project) return;
    const taken = this.sessions.flatMap((o) =>
      o !== s && !titleOf(o) && o.nth?.project === s.project ? [o.nth.n] : [],
    );
    let n = 1;
    while (taken.includes(n)) n++;
    s.nth = { project: s.project, n };
  }

  /** A phone answered the open request (09/05). The tool can run for long before its next event. */
  answered(sessionId: string, agentId?: string): void {
    const s = this.find(sessionId);
    const now = this.now();
    if (!s) return;
    if (agentId) this.closeAsk(s, agentId, now, now);
    else if (s.main.state === 'needs-input') {
      s.main = { state: 'working', message: '' };
      this.touch(s, now);
    }
    this.publish();
  }

  private find(id: string): Session | undefined {
    return this.sessions.find((s) => s.id === id);
  }

  private create(body: ClaudeHookBody, state: ClaudeState, now: number): Session {
    const session: Session = {
      id: body.session_id,
      project: body.cwd ? clip(basename(body.cwd), 256) : '',
      main: { state, message: '' },
      asks: new Map(),
      state,
      since: now,
      startedAt: now,
      heardAt: now,
      sentAt: 0,
      subagents: new Map(),
      calls: [],
      readAt: -Infinity,
    };
    // Last: a session that has only started must not hide one that is doing something.
    this.sessions = [...this.sessions, session];
    return session;
  }

  /** The session's state was reported: it becomes the newest one. */
  private touch(s: Session, now: number): void {
    this.settle(s, now);
    this.sessions = [s, ...this.sessions.filter((o) => o !== s)];
  }

  // ---------- Events of the main conversation ----------

  private fromMain(body: ClaudeHookBody, sent: number, now: number): void {
    const event = body.hook_event_name;
    let s = this.find(body.session_id);
    if (!s) {
      if (event !== 'SessionStart' && !stateForEvent(body)) return;
      s = this.create(body, 'idle', now);
    }
    s.heardAt = now;
    if (event === 'PreToolUse') {
      this.agentCalled(s, body, sent);
      // Its hook is async. An older one says nothing about now.
      if (sent < s.sentAt) return;
    }
    s.sentAt = Math.max(s.sentAt, sent);
    this.readFacts(s, body);
    if (event !== 'Notification') s.compacting = event === 'PreCompact';

    switch (event) {
      case 'SessionStart':
        // After a compaction the turn goes on. Any other start: nothing is running yet.
        if (body.source === 'compact') break;
        if (s.main.state !== 'done') s.main = { state: 'idle', message: '' };
        s.asks.clear();
        s.subagents.clear();
        delete s.background;
        this.endTurn(s);
        break;
      case 'UserPromptSubmit':
        s.turnStartedAt = sent;
        this.readTranscript(s);
        break;
      case 'PreToolUse':
      case 'PermissionRequest': {
        const tool = text(body.tool_name, S.type);
        const input = isObj(body.tool_input) ? body.tool_input : {};
        if (tool) {
          const line = activityText(tool, input);
          // The request for a call that was just announced doesn't restart its clock.
          if (event === 'PreToolUse' || s.activity?.text !== line)
            s.activity = { tool, text: line, since: sent };
        }
        break;
      }
      case 'PostToolUse':
      case 'PostToolUseFailure':
        this.agentReturned(s, body, sent);
        if (event === 'PostToolUse') this.readTranscript(s);
        break;
      case 'PostCompact':
        s.compactedAt = sent;
        this.readTranscript(s, true);
        break;
      case 'Stop':
        this.readBackground(s, body, now);
        // Ends that were never reported (an interrupted subagent, for example).
        if (backgroundTasks(body.background_tasks)?.every((t) => NO_SUBAGENT.has(t.type))) {
          for (const a of s.subagents.values()) end(a, sent);
          s.asks.clear();
        }
        this.readTranscript(s, true);
        break;
      case 'Interrupt':
        // Esc also closes a subagent's permission dialog.
        s.asks.clear();
        break;
    }

    // The reminder for a subagent's request doesn't say whose it is.
    if (event === 'Notification' && s.main.state !== 'needs-input' && openAsk(s)) return;
    const state = stateForEvent(body, s.main.state);
    if (!state) return;
    const wasActive = isActive(s.main.state);
    if (body.cwd) s.project = clip(basename(body.cwd), 256);
    s.main =
      state === 'needs-input'
        ? { state, ...askFrom(body, s.main.state === 'needs-input' ? s.main : undefined) }
        : { state, message: '' };
    delete s.error;
    if (state === 'error')
      s.error =
        typeof body.error === 'string' && /^[a-z_]{1,64}$/.test(body.error)
          ? body.error
          : 'unknown';
    const ended = state !== 'working' && state !== 'needs-input';
    if (ended) this.endTurn(s);
    this.touch(s, now);
    if (ended) this.onTurn?.('ended');
    else if (!wasActive) this.onTurn?.('active');
  }

  private endTurn(s: Session): void {
    delete s.activity;
    delete s.turnStartedAt;
    s.calls = [];
  }

  /** Title, model, effort, mode, window size and transcript, from any event that has them. */
  private readFacts(s: Session, body: ClaudeHookBody): void {
    s.givenTitle = titleText(body.session_title, S.title) ?? s.givenTitle;
    const model = text(body.to_model ?? body.model, 1000);
    if (model && model !== s.model) {
      s.model = model;
      delete s.window; // the old model's
    }
    const size = isObj(body.context_window) ? body.context_window.context_window_size : undefined;
    if (Number.isSafeInteger(size) && (size as number) > 0) s.window = size as number;
    if (isObj(body.effort)) s.effort = text(body.effort.level, S.word) ?? s.effort;
    s.mode = text(body.permission_mode, S.word) ?? s.mode;
    const path = body.transcript_path;
    if (path?.startsWith('/') && path !== s.transcript?.path)
      s.transcript = new TranscriptReader(path, this.opts.projectsDir ?? claudeProjectsDir());
  }

  /** `background_tasks` and `session_crons`, which both belong to the main conversation. */
  private readBackground(s: Session, body: ClaudeHookBody, now: number, ending?: string): void {
    const all = backgroundTasks(body.background_tasks);
    for (const t of all ?? []) {
      const a = t.id ? s.subagents.get(t.id) : undefined;
      if (a && t.description) a.description = t.description;
    }
    const tasks = all?.filter((t) => ending === undefined || t.id !== ending) ?? [];
    const nextWakeupAt = nextWakeup(body.session_crons, now);
    if (tasks.length || nextWakeupAt) s.background = { tasks, nextWakeupAt };
    else delete s.background;
  }

  // ---------- Subagents ----------

  /** An event inside a subagent: it never changes the main conversation's own state. */
  private fromSubagent(body: ClaudeHookBody, id: string, sent: number, now: number): void {
    const event = body.hook_event_name;
    const asks =
      event === 'PreToolUse' ? body.tool_name === 'AskUserQuestion' : !!stateIfAsking(body);
    let s = this.find(body.session_id);
    if (!s) {
      if (!asks) return;
      s = this.create(body, 'working', now);
    }
    s.heardAt = now;
    const agent = s.subagents.get(id);
    if (agent) agent.heardAt = now;

    if (asks) {
      const last = s.asks.get(id);
      // The async copy of a question can arrive after its answer.
      if (last && sent < last.sent) return;
      const who = text(body.agent_type, S.type);
      const ask = askFrom({ ...body, message: undefined }, last?.open, who ?? 'A subagent');
      s.asks.set(id, { sent, open: ask });
      this.touch(s, now);
      return;
    }
    switch (event) {
      case 'SubagentStart': {
        const type = text(body.agent_type, S.type);
        if (!type) return;
        const call = s.calls.findIndex((c) => c.type === type);
        const description =
          agent?.description ?? (call < 0 ? undefined : s.calls.splice(call, 1)[0]!.description);
        s.subagents.delete(id); // a resumed one becomes the newest
        s.subagents.set(id, {
          id,
          type,
          ...(description ? { description } : {}),
          state: 'running',
          startedAt: sent,
          heardAt: now,
        });
        prune(s, now);
        return;
      }
      case 'SubagentStop':
        this.closeAsk(s, id, sent, now);
        // One of Claude Code's own helpers, which never started.
        if (!agent) return;
        end(agent, sent);
        this.readBackground(s, body, now, id);
        this.readTranscript(s);
        return;
      case 'PreToolUse':
        this.agentCalled(s, body, sent);
        return;
      case 'PostToolUse':
      case 'PostToolUseFailure':
        this.closeAsk(s, id, sent, now);
        this.agentReturned(s, body, sent);
        return;
    }
  }

  private closeAsk(s: Session, id: string, sent: number, now: number): void {
    const wasOpen = s.asks.get(id)?.open;
    if (!s.asks.has(id)) return;
    s.asks.set(id, { sent });
    if (wasOpen) this.touch(s, now);
  }

  /** An `Agent` call: keeps its description for the subagent that starts next. */
  private agentCalled(s: Session, body: ClaudeHookBody, sent: number): void {
    if (body.tool_name !== 'Agent' && body.tool_name !== 'Task') return;
    const input = isObj(body.tool_input) ? body.tool_input : {};
    const type = text(input.subagent_type, S.type) ?? DEFAULT_AGENT;
    if (type === UNREPORTED_AGENT) return;
    const description = text(input.description, S.text);
    // This hook is async, so the subagent can have started already.
    const started = [...s.subagents.values()].find(
      (a) => a.type === type && !a.description && a.state === 'running' && a.startedAt >= sent,
    );
    if (started) {
      if (description) started.description = description;
    } else if (sent >= (s.turnStartedAt ?? 0))
      s.calls.push({ useId: body.tool_use_id, type, description, sent });
    s.calls.sort((a, b) => a.sent - b.sent);
    s.calls = s.calls.slice(-S.runningSubagents);
  }

  /** The result of an `Agent` call names its subagent, which settles what pairing guessed. */
  private agentReturned(s: Session, body: ClaudeHookBody, sent: number): void {
    if (body.tool_name !== 'Agent' && body.tool_name !== 'Task') return;
    if (body.tool_use_id) s.calls = s.calls.filter((c) => c.useId !== body.tool_use_id);
    const result = isObj(body.tool_response) ? body.tool_response : {};
    if (typeof result.agentId !== 'string') return;
    const agent = s.subagents.get(result.agentId);
    const description = isObj(body.tool_input) ? text(body.tool_input.description, S.text) : '';
    if (agent && description) agent.description = description;
    if (result.status !== 'completed') return;
    if (agent) end(agent, sent);
    s.asks.delete(result.agentId);
  }

  // ---------- Transcript ----------

  /** Reads what was added, after the hook got its answer. The file can lag behind the hook, so
   * the last event of a turn asks for one more read. */
  private readTranscript(s: Session, again = false): void {
    if (!s.transcript) return;
    if (again || s.reading === 'running') s.again = true;
    if (s.reading) return;
    s.reading = 'waiting';
    const wait = Math.max(0, s.readAt + TRANSCRIPT_INTERVAL_MS - this.now());
    setTimeout(() => {
      s.reading = 'running';
      s.readAt = this.now();
      void s.transcript!.read().then(() => {
        s.reading = undefined;
        s.aiTitle = titleText(s.transcript!.info.title, S.title) ?? s.aiTitle;
        if (!this.sessions.includes(s)) return;
        this.publish();
        if (!s.again) return;
        s.again = false;
        this.readTranscript(s);
      });
    }, wait).unref();
  }

  // ---------- To the phone ----------

  /** A change of any session's state goes out at once, the rest at most twice a second. */
  private publish(): void {
    if (!this.emit) return;
    const value = this.value();
    const states = JSON.stringify(
      value.sessions.map((s) => [s.sessionId, s.state, s.message, s.detail]),
    );
    const wait = this.emittedAt + EMIT_INTERVAL_MS - this.now();
    if (states === this.emittedStates && wait > 0) {
      this.emitTimer ??= setTimeout(() => {
        this.emitTimer = undefined;
        this.publish();
      }, wait).unref();
      return;
    }
    clearTimeout(this.emitTimer);
    this.emitTimer = undefined;
    this.emittedAt = this.now();
    this.emittedStates = states;
    this.emit(value);
  }

  /** The `claude` state key's provider: hands the hub the current value, then every change. */
  provider(): StatusProvider {
    return {
      matches: (key: StateKey) => key === 'claude',
      start: (_key, emit) => {
        this.emit = emit;
        this.emittedStates = '';
        this.sweep();
        this.publish();
        // "No news" and forgotten sessions come from time passing, not from an event.
        this.tick = setInterval(() => {
          this.sweep();
          this.publish();
        }, 60_000).unref();
      },
      stop: () => {
        this.emit = null;
        clearInterval(this.tick);
        clearTimeout(this.emitTimer);
        this.emitTimer = undefined;
      },
    };
  }
}

const isActive = (state: ClaudeState) =>
  state === 'working' || state === 'needs-input' || state === 'background';

/** Whether a subagent's event waits for the user. Its `PreToolUse` is judged apart. */
const stateIfAsking = (body: ClaudeHookBody) =>
  body.hook_event_name === 'PermissionRequest' ||
  (body.hook_event_name === 'Notification' && stateForEvent(body) === 'needs-input');

/** What an event asks. A Notification about the same prompt (it follows a PermissionRequest by
 * ~6 s) keeps the detail `prev` already has. */
function askFrom(body: ClaudeHookBody, prev?: Ask, agent?: string): Ask {
  const fresh = detailFor(body);
  const detail = fresh ?? prev?.detail;
  const message = (body.message ?? '').trim() || prev?.message || messageFor(fresh, agent);
  return { message: clip(message, 500), ...(detail ? { detail } : {}) };
}

const openAsk = (s: Session): Ask | undefined =>
  [...s.asks.values()].filter((a) => a.open).sort((a, b) => b.sent - a.sent)[0]?.open;

const shownState = (s: Session): ClaudeState => (openAsk(s) ? 'needs-input' : s.main.state);

const titleOf = (s: Session) => s.givenTitle ?? s.aiTitle;

/** Its title, or its project: two of one project are "Deck" and "Deck 2". */
function nameOf(s: Session): string {
  const title = titleOf(s);
  if (title) return title;
  const name = titleText(s.project, S.title - 8) ?? 'Claude';
  return s.nth && s.nth.n > 1 ? `${name} ${s.nth.n}` : name;
}

function end(a: Subagent, at: number): void {
  if (a.state === 'done') return;
  a.state = 'done';
  a.endedAt = at;
}

const isLost = (a: Subagent, now: number) =>
  a.state === 'running' && now - a.heardAt >= SUBAGENT_DROP_MS;

/** The subagents worth showing, oldest first. */
function shownSubagents(s: Session, now: number): Subagent[] {
  const all = [...s.subagents.values()];
  const running = all.filter((a) => a.state === 'running' && !isLost(a, now));
  const done = all
    .filter((a) => a.state === 'done')
    .sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
  const keep = new Set([...running.slice(-S.runningSubagents), ...done.slice(-S.doneSubagents)]);
  return all.filter((a) => keep.has(a));
}

/** Forgets the rest, so a long session doesn't collect them. */
function prune(s: Session, now: number): void {
  const keep = new Set(shownSubagents(s, now));
  for (const a of s.subagents.values()) if (!keep.has(a)) s.subagents.delete(a.id);
  for (const [id, a] of s.asks) if (!a.open && !s.subagents.has(id)) s.asks.delete(id);
}

function toProtocol(s: Session, now: number): ClaudeSession {
  const ask = s.main.state === 'needs-input' ? undefined : openAsk(s);
  const { state, message, detail } = ask ? { state: 'needs-input' as const, ...ask } : s.main;
  const subagents = shownSubagents(s, now).map(({ heardAt, ...a }) => ({
    ...a,
    ...(a.state === 'running' && now - heardAt >= SUBAGENT_QUIET_MS
      ? { quiet: true as const }
      : {}),
  }));

  const read = s.transcript?.info ?? {};
  // An answer from before the compaction says nothing about the size after it.
  const size = read.context && read.context.at > (s.compactedAt ?? 0) ? read.context : undefined;
  const compaction = s.compacting
    ? ('running' as const)
    : !size && (read.compacted || s.compactedAt)
      ? ('done' as const)
      : undefined;
  const context = {
    ...(size ? { tokens: size.tokens } : {}),
    ...(s.window ? { window: s.window } : {}),
    ...(compaction ? { compaction } : {}),
  };
  const tokens = read.tokens && {
    ...read.tokens,
    ...(read.costUsd === undefined ? {} : { costUsd: read.costUsd }),
  };

  const wakeup = s.background?.nextWakeupAt;
  const nextWakeupAt = wakeup && wakeup > now ? wakeup : undefined;
  const tasks = (s.background?.tasks ?? [])
    .slice(0, S.tasks)
    .map(({ type, description }) => ({ type, ...(description ? { description } : {}) }));

  return {
    sessionId: s.id,
    state,
    project: s.project,
    message,
    at: s.heardAt,
    title: nameOf(s),
    startedAt: s.startedAt,
    since: s.since,
    ...(isQuiet(s, now) ? { quiet: true as const } : {}),
    ...(detail ? { detail } : {}),
    ...(subagents.length ? { subagents } : {}),
    ...(Object.keys(context).length ? { context } : {}),
    ...(s.activity ? { activity: s.activity } : {}),
    ...(s.turnStartedAt ? { turnStartedAt: s.turnStartedAt } : {}),
    ...(s.model ? { model: modelName(s.model) } : {}),
    ...(s.effort ? { effort: s.effort } : {}),
    ...(s.mode ? { mode: s.mode } : {}),
    ...(tasks.length || nextWakeupAt
      ? { background: { tasks, ...(nextWakeupAt ? { nextWakeupAt } : {}) } }
      : {}),
    ...(tokens ? { tokens } : {}),
    ...(state === 'error' && s.error ? { error: s.error } : {}),
  };
}
