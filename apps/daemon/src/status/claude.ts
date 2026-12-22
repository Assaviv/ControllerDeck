import { basename } from 'node:path';
import { z } from 'zod';
import {
  CLAUDE_DETAIL_LIMITS as L,
  MAX_CLAUDE_SESSIONS,
  type ClaudeDetail,
  type ClaudeSession,
  type ClaudeState,
  type ClaudeValue,
  type StateKey,
} from '@controllerdeck/protocol';
import type { StatusProvider } from './hub.js';

// Claude Code status (05/03). Unlike the polled providers this one is pushed: Claude Code's
// hooks POST to `/hooks/claude`, which calls `ClaudeStatus.handle`. The sessions are kept
// whether or not anyone is subscribed, so a deck that subscribes later sees the latest state.

/** A session not heard from in this long is dropped at the next update. */
export const CLAUDE_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * The hook JSON Claude Code writes to the hook's stdin. Only the fields we use are checked;
 * the rest (`transcript_path`, `prompt`, …) are ignored and never stored.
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
});
export type ClaudeHookBody = z.infer<typeof ClaudeHookBody>;

const EVENT_STATE: Record<string, ClaudeState> = {
  UserPromptSubmit: 'working',
  Stop: 'done',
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
  // Registered only for AskUserQuestion, whose questions are shown to the user right away.
  if (body.hook_event_name === 'PreToolUse')
    return body.tool_name === 'AskUserQuestion' ? 'needs-input' : null;
  if (body.hook_event_name === 'Notification') {
    const type = body.notification_type;
    if (type === undefined || ASKS.has(type)) return 'needs-input';
    // ~60 s with no prompt typed: waiting for the user. Keep a "Done", fix anything else.
    if (type === 'idle_prompt') return prev && prev !== 'done' && prev !== 'idle' ? 'idle' : null;
    return null;
  }
  // A tool finished: if it was waiting on the user (a permission prompt, a question), the
  // user has answered and Claude is back at work. Otherwise nothing changes.
  if (body.hook_event_name === 'PostToolUse' || body.hook_event_name === 'PostToolUseFailure')
    return prev === 'needs-input' ? 'working' : null;
  return EVENT_STATE[body.hook_event_name] ?? null;
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

type Input = Record<string, unknown>;
const isObj = (v: unknown): v is Input => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A trimmed, clipped string field, or undefined when missing, empty or not a string. */
const text = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t ? clip(t, max) : undefined;
};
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
function messageFor(detail: ClaudeDetail | undefined): string {
  if (!detail) return '';
  if (detail.kind === 'permission') return `Claude needs your permission to use ${detail.tool}`;
  return detail.questions[0]!.question || 'Claude has a question';
}

export class ClaudeStatus {
  private sessions: ClaudeSession[] = [];
  private emit: ((value: unknown) => void) | null = null;

  constructor(private readonly now: () => number = Date.now) {}

  value(): ClaudeValue {
    return { sessions: this.sessions };
  }

  /** Applies one hook event. Returns false when the event isn't one we track. */
  handle(body: ClaudeHookBody): boolean {
    if (body.hook_event_name === 'SessionEnd') {
      const before = this.sessions.length;
      this.sessions = this.sessions.filter((s) => s.sessionId !== body.session_id);
      if (this.sessions.length === before) return false;
      this.emit?.(this.value());
      return true;
    }
    const prev = this.sessions.find((s) => s.sessionId === body.session_id);
    const state = stateForEvent(body, prev?.state);
    if (!state) return false;
    const at = this.now();
    const session: ClaudeSession = {
      sessionId: body.session_id,
      state,
      project: body.cwd ? clip(basename(body.cwd), 256) : (prev?.project ?? ''),
      message: '',
      at,
    };
    if (state === 'needs-input') {
      // A Notification about the same prompt (it follows a PermissionRequest by ~6 s) keeps
      // the detail we already have; any other state drops it.
      const fresh = detailFor(body);
      const still = !fresh && prev?.state === 'needs-input' ? prev : undefined;
      const detail = fresh ?? still?.detail;
      const message = (body.message ?? '').trim();
      session.message = clip(message || still?.message || messageFor(fresh), 500);
      if (detail) session.detail = detail;
    }
    this.sessions = [
      session,
      ...this.sessions.filter(
        (s) => s.sessionId !== session.sessionId && at - s.at < CLAUDE_SESSION_TTL_MS,
      ),
    ].slice(0, MAX_CLAUDE_SESSIONS);
    this.emit?.(this.value());
    return true;
  }

  /** The `claude` state key's provider: hands the hub the current value, then every change. */
  provider(): StatusProvider {
    return {
      matches: (key: StateKey) => key === 'claude',
      start: (_key, emit) => {
        this.emit = emit;
        emit(this.value());
      },
      stop: () => {
        this.emit = null;
      },
    };
  }
}
