import { createHash, randomUUID } from 'node:crypto';
import {
  CLAUDE_REQUEST_LIMITS as L,
  type ClaudeAskMessage,
  type ClaudeRequest,
  type ClaudeWatch,
} from '@controllerdeck/protocol';
import { NO_SUBAGENT, type ClaudeHookBody } from '../status/claude.js';
import { backgroundTasks, isObj } from '../status/claudeDetails.js';
import { send } from '../ws/send.js';
import type { DeckSocket } from '../ws/socket.js';
import { permissionRequest, questionRequest } from './request.js';

// Claude Code's open requests in full (09/05), fed by its hooks. In memory only, never logged,
// and dropped when the request ends. A socket gets one only while its sheet shows that session.

/** Most open requests kept; the oldest is dropped. */
export const MAX_ASKS = 32;
/** A request that nothing ended (a crashed session, for example) is dropped after this. */
export const ASK_TTL_MS = 24 * 60 * 60 * 1000;
/** The hooks for one tool call start within this time of each other. */
const SAME_CALL_MS = 2000;

const QUESTION = 'AskUserQuestion';

interface Ask {
  id: string;
  /** A hash of whose request it is and of the whole input. */
  key: string;
  session: string;
  /** The subagent's id; undefined = the main conversation. */
  agent?: string;
  agentType?: string;
  tool: string;
  /** When its hook started. */
  sent: number;
  request: ClaudeRequest;
}

interface Watcher {
  session: string;
  /** The request this socket was sent last. */
  shown?: string;
  /** What it was told, without the request itself. */
  state?: string;
}

const inputOf = (body: ClaudeHookBody) => (isObj(body.tool_input) ? body.tool_input : {});
const toolOf = (body: ClaudeHookBody) => (typeof body.tool_name === 'string' ? body.tool_name : '');

function keyOf(body: ClaudeHookBody): string {
  const input = inputOf(body);
  // After the answer its input also has the answers.
  const what = toolOf(body) === QUESTION ? input.questions : input;
  return createHash('sha256')
    .update(JSON.stringify([body.session_id, body.agent_id, toolOf(body), what]))
    .digest('base64');
}

export class ClaudeAsks {
  /** Oldest first. */
  private asks: Ask[] = [];
  /** Requests that ended, by key, with the time: a background hook may still arrive. */
  private readonly closed = new Map<string, number>();
  private readonly watchers = new Map<DeckSocket, Watcher>();

  constructor(private readonly now: () => number = Date.now) {}

  get size(): number {
    return this.asks.length;
  }

  /** Any hook event. `sent` = when its hook started. */
  handle(body: ClaudeHookBody, sent = Infinity): void {
    sent = Math.min(sent, this.now());
    this.end((a) => this.now() - a.sent > ASK_TTL_MS, sent);
    const event = body.hook_event_name;
    if (event === 'PermissionRequest' || (event === 'PreToolUse' && toolOf(body) === QUESTION))
      this.open(body, sent);
    else this.end((a) => a.sent <= sent && this.isEndedBy(a, body, sent), sent, 'pc');
  }

  /** The request of this event: the open one, or a new one. */
  private open(body: ClaudeHookBody, sent: number): Ask | undefined {
    const tool = toolOf(body);
    const key = keyOf(body);
    if (!tool || sent <= (this.closed.get(key) ?? -1)) return undefined;
    // Two events tell of the same request.
    const same = this.asks.find((a) => a.key === key && Math.abs(a.sent - sent) < SAME_CALL_MS);
    if (same) return same;
    // Asked again: the one before was answered.
    this.end((a) => a.key === key && a.sent < sent, sent - 1, 'pc');
    const input = inputOf(body);
    const ask: Ask = {
      id: randomUUID(),
      key,
      session: body.session_id,
      agent: body.agent_id,
      agentType: body.agent_id && (body.agent_type || 'subagent').slice(0, L.name),
      tool,
      sent,
      request: tool === QUESTION ? questionRequest(input) : permissionRequest(tool, input),
    };
    this.asks.push(ask);
    const oldest = this.asks.length > MAX_ASKS ? this.asks[0] : undefined;
    if (oldest) this.end((a) => a === oldest, sent);
    this.publish(ask.session);
    return ask;
  }

  /**
   * Whether an event shows that a request was answered. Claude Code has no event for the answer
   * itself: after "Yes" the next one is the finished tool, after "No" whatever comes next. In
   * doubt it counts as answered, because the PC's prompt always works.
   */
  private isEndedBy(a: Ask, body: ClaudeHookBody, sent: number): boolean {
    if (a.session !== body.session_id) return false;
    const sameAgent = a.agent === body.agent_id;
    switch (body.hook_event_name) {
      case 'SessionEnd':
      case 'Interrupt':
        return true;
      case 'SessionStart':
        return body.source !== 'compact';
      case 'Stop':
      case 'StopFailure':
        return (
          sameAgent ||
          // Nothing runs any more that could be the subagent.
          backgroundTasks(body.background_tasks)?.every((t) => NO_SUBAGENT.has(t.type)) === true
        );
      case 'UserPromptSubmit':
      case 'SubagentStop':
        return sameAgent;
      case 'Notification':
        return sameAgent && body.notification_type === 'idle_prompt';
      case 'PreToolUse':
        // Calls made together start together. A later one means that Claude went on.
        return sameAgent && sent > a.sent + SAME_CALL_MS;
      case 'PostToolUse':
      case 'PostToolUseFailure': {
        const r = isObj(body.tool_response) ? body.tool_response : {};
        if (a.agent && r.agentId === a.agent && r.status === 'completed') return true;
        return sameAgent && a.key === keyOf(body);
      }
      default:
        return false;
    }
  }

  private end(which: (a: Ask) => boolean, at: number, by?: 'pc'): void {
    const ended = this.asks.filter(which);
    if (!ended.length) return;
    this.asks = this.asks.filter((a) => !ended.includes(a));
    for (const a of ended) {
      this.closed.delete(a.key);
      this.closed.set(a.key, at);
    }
    for (const key of [...this.closed.keys()].slice(0, -MAX_ASKS)) this.closed.delete(key);
    const ids = new Set(ended.map((a) => a.id));
    for (const session of new Set(ended.map((a) => a.session))) this.publish(session, ids, by);
  }

  // ---------- To the phone ----------

  watch(msg: ClaudeWatch, socket: DeckSocket): void {
    this.watchers.delete(socket);
    if (msg.sessionId === null) return;
    const w: Watcher = { session: msg.sessionId };
    this.watchers.set(socket, w);
    this.tell(socket, w);
  }

  drop(socket: DeckSocket): void {
    this.watchers.delete(socket);
  }

  private publish(session: string, ended?: Set<string>, by?: 'pc'): void {
    for (const [socket, w] of this.watchers) {
      if (w.session !== session) continue;
      this.tell(socket, w, w.shown && ended?.has(w.shown) ? by : undefined);
    }
  }

  private tell(socket: DeckSocket, w: Watcher, ended?: 'pc'): void {
    const open = this.asks.filter((a) => a.session === w.session);
    const ask = open[0];
    const state = JSON.stringify([ask?.id, open.length]);
    if (state === w.state) return;
    w.state = state;
    w.shown = ask?.id;
    const msg: ClaudeAskMessage = {
      type: 'claude.ask',
      sessionId: w.session,
      total: open.length,
      ...(ask
        ? {
            ask: {
              askId: ask.id,
              ...(ask.agentType ? { agent: ask.agentType } : {}),
              request: ask.request,
            },
          }
        : {}),
      ...(ended ? { ended } : {}),
    };
    send(socket, msg);
  }
}
