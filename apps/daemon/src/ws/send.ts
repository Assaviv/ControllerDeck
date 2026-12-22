import type { ServerMessage } from '@controllerdeck/protocol';
import type { DeckSocket } from '../ws/socket.js';

export const CLOSE_POLICY = 1008;
export const CLOSE_UNAUTHORIZED = 4401;

export function send(socket: DeckSocket, msg: ServerMessage): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
}
