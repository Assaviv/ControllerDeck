import type { FastifyBaseLogger } from 'fastify';
import type { WebSocket } from 'ws';
import { ClientMessage, type Invoke } from '@controllerdeck/protocol';
import { CLOSE_POLICY, send } from './send.js';
import { Session, type AuthContext } from '../auth/session.js';

export { CLOSE_POLICY, CLOSE_UNAUTHORIZED, send } from './send.js';

/** Parses one frame. Returns null (after sending `error` and closing 1008) when invalid. */
export function parseFrame(
  socket: WebSocket,
  raw: Buffer | ArrayBuffer | Buffer[],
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
  invoke: (msg: Invoke, socket: WebSocket, session: Session) => Promise<void>;
}

export function handleConnection(socket: WebSocket, ctx: ConnectionContext): void {
  const session = new Session(socket, ctx);
  // Frames are handled one at a time, in order, so auth state never races.
  let queue: Promise<void> = Promise.resolve();
  socket.on('message', (raw, isBinary) => {
    const msg = parseFrame(socket, raw, isBinary, ctx.log);
    if (!msg) return;
    queue = queue
      .then(async () => {
        if (socket.readyState !== socket.OPEN) return;
        const forApp = await session.handle(msg);
        if (forApp && msg.type === 'invoke') await ctx.invoke(msg, socket, session);
      })
      .catch((err) => {
        ctx.log.error({ err }, 'message handling failed');
        send(socket, { type: 'error', code: 'internal' });
      });
  });
  socket.on('close', () => session.close());
}
