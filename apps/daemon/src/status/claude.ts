import { basename } from 'node:path';
import { z } from 'zod';
import {
  MAX_CLAUDE_SESSIONS,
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
      message: state === 'needs-input' ? clip((body.message ?? '').trim(), 500) : '',
      at,
    };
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
