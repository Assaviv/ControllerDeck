import { createHash, randomUUID } from 'node:crypto';
import {
  CLAUDE_REQUEST_LIMITS as L,
  type ClaudeAnswer,
  type ClaudeAskMessage,
  type ClaudeRequest,
  type ClaudeWatch,
} from '@controllerdeck/protocol';
import { NO_SUBAGENT, type ClaudeHookBody } from '../status/claude.js';
import { backgroundTasks, isObj, type Input } from '../status/claudeDetails.js';
import { send } from '../ws/send.js';
import type { DeckSocket } from '../ws/socket.js';
import { ALLOW, answerQuestion, canAllow, DENY, type HookOutput } from './approve.js';
import { permissionRequest, questionRequest } from './request.js';

// Claude Code's open requests in full (09/05), fed by its hooks. In memory only, never logged,
// and dropped when the request ends. A socket gets one only while its sheet shows that session.
//
// A request can also have a hook that waits (`claude-ask.sh`), and then a phone with the right
// can answer it. The PC shows its own prompt all the time, and the first answer counts. Claude
// Code doesn't end the hook when the PC answered, so this does (seen in step 0 of the spec).

/** Most open requests kept; the oldest is dropped. */
export const MAX_ASKS = 32;
/** A request that nothing ended (a crashed session, for example) is dropped after this. */
export const ASK_TTL_MS = 24 * 60 * 60 * 1000;
/** The hooks for one tool call start within this time of each other. */
const SAME_CALL_MS = 2000;

/** How long a hook waits. Claude Code's own limit is 10 minutes. */
export const WAIT_MS = 9 * 60 * 1000;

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
  /** It was shown in full, and is of a kind that a phone may allow. */
  allowable: boolean;
  /** Only for a question that can be answered: Claude Code wants it back with the answer. */
  question?: Input;
  /** Ends the waiting hook: with an answer, or without one (the PC's prompt decides). */
  waiter?: (output?: HookOutput) => void;
}

export interface ClaudeAsksOptions {
  now?: () => number;
  /** Asked at every answer, not only when the request is shown. */
  mayAnswer?: (deviceId: string) => boolean;
  /** A phone that may answer is connected. */
  canAnyoneAnswer?: () => boolean;
  onAnswered?: (a: {
    deviceId: string;
    tool: string;
    decision: 'allow' | 'deny' | 'answer';
    session: string;
    agent?: string;
    /** Whoever asked has no other request open. */
    last: boolean;
  }) => void;
  /** Files in here are never changed with a phone's approval. */
  protectedDirs?: readonly string[];
}

interface Watcher {
  session: string;
  deviceId: string;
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

  private readonly now: () => number;

  constructor(private readonly opts: ClaudeAsksOptions = {}) {
    this.now = opts.now ?? Date.now;
  }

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
    const request = tool === QUESTION ? questionRequest(input) : permissionRequest(tool, input);
    const allowable = canAllow(tool, input, request, {
      cwd: body.cwd,
      protectedDirs: this.opts.protectedDirs ?? [],
    });
    const ask: Ask = {
      id: randomUUID(),
      key,
      session: body.session_id,
      agent: body.agent_id,
      agentType: body.agent_id && (body.agent_type || 'subagent').slice(0, L.name),
      tool,
      sent,
      request,
      allowable,
      ...(tool === QUESTION && allowable ? { question: input } : {}),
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

  private end(which: (a: Ask) => boolean, at: number, by?: 'pc' | 'phone'): void {
    const ended = this.asks.filter(which);
    if (!ended.length) return;
    this.asks = this.asks.filter((a) => !ended.includes(a));
    for (const a of ended) {
      a.waiter?.();
      a.waiter = undefined;
      this.closed.delete(a.key);
      this.closed.set(a.key, at);
    }
    for (const key of [...this.closed.keys()].slice(0, -MAX_ASKS)) this.closed.delete(key);
    const ids = new Set(ended.map((a) => a.id));
    for (const session of new Set(ended.map((a) => a.session))) this.publish(session, ids, by);
  }

  // ---------- Answering ----------

  /**
   * A hook that waits for a phone. Over at once when no phone could answer, so the setting is
   * the only switch. `cancel`: the hook is gone.
   */
  wait(
    body: ClaudeHookBody,
    sent = Infinity,
  ): { answer: Promise<HookOutput | undefined>; cancel: () => void } {
    const none = { answer: Promise.resolve(undefined), cancel: () => {} };
    // `dontAsk`: the user wants no questions; Claude Code would refuse this without asking.
    if (!this.opts.canAnyoneAnswer?.() || body.permission_mode === 'dontAsk') return none;
    const ask = this.open(body, Math.min(sent, this.now()));
    if (!ask || ask.waiter) return none;
    let cancel = () => {};
    const answer = new Promise<HookOutput | undefined>((resolve) => {
      const timer = setTimeout(() => cancel(), WAIT_MS);
      const settle = (output?: HookOutput) => {
        clearTimeout(timer);
        resolve(output);
      };
      ask.waiter = settle;
      cancel = () => {
        settle();
        if (ask.waiter !== settle) return;
        // The PC's prompt is still there, so the request stays readable.
        ask.waiter = undefined;
        this.publish(ask.session);
      };
    });
    this.publish(ask.session);
    return { answer, cancel };
  }

  answer(msg: ClaudeAnswer, socket: DeckSocket, deviceId: string): void {
    const refuse = (code: string) => send(socket, { type: 'error', code });
    if (!this.opts.mayAnswer?.(deviceId)) return refuse('ask_not_allowed');
    const ask = this.asks.find((a) => a.id === msg.askId);
    // Only the request that this phone was shown.
    if (!ask?.waiter || this.watchers.get(socket)?.shown !== ask.id) return refuse('ask_closed');
    const output = this.outputFor(ask, msg);
    if (!output) return refuse('ask_refused');
    ask.waiter(output);
    ask.waiter = undefined;
    this.end((a) => a === ask, this.now(), 'phone');
    this.opts.onAnswered?.({
      deviceId,
      tool: ask.request.kind === 'permission' ? ask.request.tool : QUESTION,
      decision: msg.decision ?? 'answer',
      session: ask.session,
      agent: ask.agent,
      last: !this.asks.some((a) => a.session === ask.session && a.agent === ask.agent),
    });
  }

  private outputFor(ask: Ask, msg: ClaudeAnswer): HookOutput | undefined {
    if (msg.decision === 'deny') return DENY;
    if (!ask.allowable) return undefined;
    if (msg.labels) return ask.question && answerQuestion(ask.question, msg.labels);
    return ask.tool === QUESTION ? undefined : ALLOW;
  }

  /** Someone got or lost the right. Without anyone who has it, no hook waits. */
  rightChanged(): void {
    if (!this.opts.canAnyoneAnswer?.()) this.close();
    for (const [socket, w] of this.watchers) this.tell(socket, w);
  }

  /** Lets every waiting hook go. */
  close(): void {
    for (const a of this.asks) {
      a.waiter?.();
      a.waiter = undefined;
    }
  }

  // ---------- To the phone ----------

  watch(msg: ClaudeWatch, socket: DeckSocket, deviceId: string): void {
    this.watchers.delete(socket);
    if (msg.sessionId === null) return;
    const w: Watcher = { session: msg.sessionId, deviceId };
    this.watchers.set(socket, w);
    this.tell(socket, w);
  }

  drop(socket: DeckSocket): void {
    this.watchers.delete(socket);
  }

  private publish(session: string, ended?: Set<string>, by?: 'pc' | 'phone'): void {
    for (const [socket, w] of this.watchers) {
      if (w.session !== session) continue;
      this.tell(socket, w, w.shown && ended?.has(w.shown) ? by : undefined);
    }
  }

  private tell(socket: DeckSocket, w: Watcher, ended?: 'pc' | 'phone'): void {
    const open = this.asks.filter((a) => a.session === w.session);
    const ask = open[0];
    const right = this.opts.mayAnswer?.(w.deviceId) === true;
    const answer = right && ask?.waiter ? (ask.allowable ? 'all' : 'deny') : undefined;
    const state = JSON.stringify([ask?.id, open.length, right, answer]);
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
              ...(answer ? { answer } : {}),
            },
          }
        : {}),
      ...(right ? { right } : {}),
      ...(ended ? { ended } : {}),
    };
    send(socket, msg);
  }
}
