import type { FastifyBaseLogger } from 'fastify';
import {
  ClientMessage,
  isInputMessage,
  type CatalogOptions,
  type ClaudeAnswer,
  type ClaudeWatch,
  type InputMessage,
  type Invoke,
  type PromptResponse,
  type SliderSet,
  type StateSubscribe,
  type StateUnsubscribe,
} from '@controllerdeck/protocol';
import type { ConfigSync } from './config-sync.js';
import type { Admin } from './admin.js';
import type { AnswerRight } from '../claude/right.js';
import { CLOSE_POLICY, send } from './send.js';
import { Session, type AuthContext } from '../auth/session.js';
import type { DeckSocket } from '../ws/socket.js';

export { CLOSE_POLICY, CLOSE_UNAUTHORIZED, send } from './send.js';

/** Parses one frame. Returns null (after sending `error` and closing 1008) when invalid. */
export function parseFrame(
  socket: DeckSocket,
  raw: { toString(): string },
  isBinary: boolean,
  log: FastifyBaseLogger,
): ClientMessage | null {
  let data: unknown;
  try {
    if (isBinary) throw new Error('binary frame');
    data = JSON.parse(raw.toString());
  } catch {
    data = undefined;
  }
  const parsed = ClientMessage.safeParse(data);
  if (!parsed.success) {
    log.warn('invalid frame, closing socket');
    send(socket, { type: 'error', code: 'bad_frame', message: 'Invalid message' });
    socket.close(CLOSE_POLICY, 'bad frame');
    return null;
  }
  return parsed.data;
}

export interface ConnectionContext extends AuthContext {
  /** Handles an `invoke` from an authenticated socket. */
  invoke: (msg: Invoke, socket: DeckSocket, session: Session) => Promise<void>;
  /** `config.get` / `config.put` from an authenticated socket. */
  config: Pick<ConfigSync, 'get' | 'put'>;
  /** Handles `catalog.options` from an authenticated socket. */
  catalogOptions: (msg: CatalogOptions, socket: DeckSocket) => Promise<void>;
  /** Called right after a socket authenticates (`hello.ok`): sends the catalog. */
  onAuthenticated: (socket: DeckSocket) => void;
  /** `prompt.response` from an authenticated socket (02/04). */
  promptResponse?: (msg: PromptResponse, socket: DeckSocket) => void;
  /** Live status keys (05/02): subscribe/unsubscribe from authenticated sockets, drop on close. */
  state?: {
    subscribe(msg: StateSubscribe, socket: DeckSocket): void;
    unsubscribe(msg: StateUnsubscribe, socket: DeckSocket): void;
    drop(socket: DeckSocket): void;
  };
  /** Devices, history and health for the management screens (03/07). */
  admin?: Admin;
  /** Claude's open requests (09/05): the sheet of an authenticated socket shows a session. */
  claudeAsks?: {
    watch(msg: ClaudeWatch, socket: DeckSocket, deviceId: string): void;
    answer(msg: ClaudeAnswer, socket: DeckSocket, deviceId: string): void;
    drop(socket: DeckSocket): void;
  };
  /** Turning the right to answer them on and off. */
  answerRight?: AnswerRight;
  /** `slider.set` from authenticated sockets (05/04); `drop` stops a socket's scrolling. */
  sliders?: {
    set(msg: SliderSet, socket: DeckSocket): void;
    drop(socket: DeckSocket): void;
  };
  /** Trackpad and keyboard input (05/05): `input.*` from authenticated sockets. */
  input?: {
    handle(msg: InputMessage, socket: DeckSocket): void;
    /** The socket closed: release any button it holds (drag lock). */
    drop(socket: DeckSocket): void;
  };
}

export function handleConnection(socket: DeckSocket, ctx: ConnectionContext): void {
  const session = new Session(socket, ctx);
  // Frames are handled one at a time, in order, so auth state never races.
  let queue: Promise<void> = Promise.resolve();
  socket.on('message', (raw, isBinary) => {
    const msg = parseFrame(socket, raw, isBinary, ctx.log);
    if (!msg) return;
    // The invoke waiting on this answer holds the queue, so answers skip it (authed only).
    if (msg.type === 'prompt.response' && session.deviceId !== null) {
      ctx.promptResponse?.(msg, socket);
      return;
    }
    // Pointer motion arrives every frame: never wait behind a slow config.put (authed only).
    if (isInputMessage(msg) && session.deviceId !== null) {
      ctx.input?.handle(msg, socket);
      return;
    }
    queue = queue
      .then(async () => {
        if (socket.readyState !== socket.OPEN) return;
        const wasAuthed = session.deviceId !== null;
        const forApp = await session.handle(msg);
        if (!wasAuthed && session.deviceId !== null) ctx.onAuthenticated(socket);
        if (!forApp) return;
        // Invokes run alongside each other: one slow or stuck action (up to its timeout)
        // must not freeze every other button. Auth was settled above, in order.
        if (msg.type === 'invoke') {
          ctx.invoke(msg, socket, session).catch((err: unknown) => {
            ctx.log.error({ err }, 'invoke failed');
            send(socket, { type: 'error', code: 'internal' });
          });
        } else if (msg.type === 'catalog.options') await ctx.catalogOptions(msg, socket);
        else if (msg.type === 'config.get') ctx.config.get(socket);
        else if (msg.type === 'config.put') await ctx.config.put(msg, socket);
        else if (msg.type === 'prompt.response') ctx.promptResponse?.(msg, socket);
        else if (msg.type === 'state.subscribe') ctx.state?.subscribe(msg, socket);
        else if (msg.type === 'state.unsubscribe') ctx.state?.unsubscribe(msg, socket);
        // Not awaited: the set runs in the tile's lane, and the next frame may replace it.
        else if (msg.type === 'slider.set') ctx.sliders?.set(msg, socket);
        else if (msg.type === 'devices.list') ctx.admin?.devicesList(socket, session.deviceId);
        else if (msg.type === 'devices.revoke')
          await ctx.admin?.devicesRevoke(msg, socket, session.deviceId);
        else if (msg.type === 'history.list') await ctx.admin?.historyList(socket);
        else if (msg.type === 'history.get') await ctx.admin?.historyGet(msg, socket);
        else if (msg.type === 'health.get') await ctx.admin?.health(socket);
        else if (msg.type === 'claude.watch') ctx.claudeAsks?.watch(msg, socket, session.deviceId!);
        else if (msg.type === 'claude.answer')
          ctx.claudeAsks?.answer(msg, socket, session.deviceId!);
        else if (msg.type === 'claude.answers.request')
          await ctx.answerRight?.request(socket, session.deviceId!);
        else if (msg.type === 'claude.answers.confirm')
          await ctx.answerRight?.confirm(msg, socket, session.deviceId!);
        else if (msg.type === 'claude.answers.off')
          await ctx.answerRight?.off(msg, socket, session.deviceId!);
        else if (isInputMessage(msg)) ctx.input?.handle(msg, socket);
      })
      .catch((err) => {
        ctx.log.error({ err }, 'message handling failed');
        send(socket, { type: 'error', code: 'internal' });
      });
  });
  socket.on('close', () => {
    session.close();
    // Stops any provider only this socket was keeping alive (and kills its child process).
    ctx.state?.drop(socket);
    ctx.claudeAsks?.drop(socket);
    ctx.answerRight?.release(socket);
    ctx.sliders?.drop(socket);
    ctx.input?.drop(socket);
  });
}
