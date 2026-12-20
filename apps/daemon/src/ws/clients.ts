import type { WebSocket } from 'ws';
import type { ServerMessage } from '@controllerdeck/protocol';
import { send } from './connection.js';

/** Authenticated sockets that receive server-initiated broadcasts. */
export class ClientSet {
  private readonly sockets = new Set<WebSocket>();

  add(socket: WebSocket): void {
    this.sockets.add(socket);
    socket.once('close', () => this.sockets.delete(socket));
  }

  get size(): number {
    return this.sockets.size;
  }

  broadcast(msg: ServerMessage): void {
    for (const s of this.sockets) send(s, msg);
  }
}
