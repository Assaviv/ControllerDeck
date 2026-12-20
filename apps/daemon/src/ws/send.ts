import type { WebSocket } from 'ws';
import type { ServerMessage } from '@controllerdeck/protocol';

export const CLOSE_POLICY = 1008;
export const CLOSE_UNAUTHORIZED = 4401;

export function send(socket: WebSocket, msg: ServerMessage): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
}
