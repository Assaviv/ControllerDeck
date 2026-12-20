import type { FastifyBaseLogger } from 'fastify';
import type { WebSocket } from 'ws';
import { ClientMessage, type ServerMessage } from '@controllerdeck/protocol';

export const CLOSE_POLICY = 1008;
export const CLOSE_UNAUTHORIZED = 4401;

export function send(socket: WebSocket, msg: ServerMessage): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
}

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

/** Feature 02 placeholder: no auth yet, so nothing but hello/pair is even looked at. */
export function handleConnection(socket: WebSocket, log: FastifyBaseLogger): void {
  socket.on('message', (raw, isBinary) => {
    const msg = parseFrame(socket, raw, isBinary, log);
    if (!msg) return;
    switch (msg.type) {
      case 'hello':
      case 'pair.request':
      case 'pair.confirm':
        send(socket, { type: 'error', code: 'not_implemented' });
        return;
      default:
        socket.close(CLOSE_UNAUTHORIZED, 'unauthenticated');
    }
  });
}
