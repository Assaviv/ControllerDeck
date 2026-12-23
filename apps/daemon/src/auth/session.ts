import type { FastifyBaseLogger } from 'fastify';
import { PROTOCOL_VERSION, isInputMessage, type ClientMessage } from '@controllerdeck/protocol';
import type { DeviceStore } from './devices.js';
import type { PairingManager } from './pairing.js';
import { CLOSE_POLICY, CLOSE_UNAUTHORIZED, send } from '../ws/send.js';
import type { DeckSocket } from '../ws/socket.js';

export interface AuthContext {
  devices: DeviceStore;
  pairing: PairingManager;
  /** Live sockets per device, so revoking closes them. */
  sockets: Map<string, Set<DeckSocket>>;
  log: FastifyBaseLogger;
  /** A device lost or got the right to answer Claude (09/05). */
  answersChanged?: () => void;
}

/**
 * Per-socket auth state. Until `hello` carries a valid token only `hello` and `pair.*` are
 * accepted; anything else closes the socket with 4401.
 */
export class Session {
  deviceId: string | null = null;

  constructor(
    private readonly socket: DeckSocket,
    private readonly ctx: AuthContext,
  ) {}

  /** Handles auth messages. Returns true when the message is for the authenticated layer. */
  async handle(msg: ClientMessage): Promise<boolean> {
    if (this.deviceId) {
      if (
        msg.type === 'invoke' ||
        msg.type === 'catalog.options' ||
        msg.type === 'config.get' ||
        msg.type === 'config.put' ||
        msg.type === 'prompt.response' ||
        msg.type === 'state.subscribe' ||
        msg.type === 'state.unsubscribe' ||
        msg.type === 'slider.set' ||
        msg.type === 'devices.list' ||
        msg.type === 'devices.revoke' ||
        msg.type === 'history.list' ||
        msg.type === 'history.get' ||
        msg.type === 'health.get' ||
        msg.type === 'claude.watch' ||
        msg.type === 'claude.answer' ||
        msg.type === 'claude.answers.request' ||
        msg.type === 'claude.answers.confirm' ||
        msg.type === 'claude.answers.off' ||
        isInputMessage(msg)
      ) {
        return true;
      }
      // Already authenticated: hello/pair are no-ops.
      if (msg.type === 'hello') send(this.socket, { type: 'hello.ok', deviceId: this.deviceId });
      return false;
    }
    switch (msg.type) {
      case 'hello':
        this.hello(msg.v, msg.token);
        return false;
      case 'pair.request': {
        const r = await this.ctx.pairing.request(msg.deviceName, this.socket);
        if (!r.ok) send(this.socket, { type: 'error', code: r.error });
        else if (r.terminal) send(this.socket, { type: 'code.shown', where: 'terminal' });
        return false;
      }
      case 'pair.confirm': {
        const r = this.ctx.pairing.confirm(msg.code, this.socket);
        if (!r.ok) {
          send(this.socket, {
            type: 'error',
            code: r.error,
            message: r.attemptsLeft !== undefined ? `${r.attemptsLeft} attempts left` : undefined,
          });
          return false;
        }
        const { deviceId, token } = await this.ctx.devices.add(r.deviceName);
        this.ctx.log.info({ deviceId, name: r.deviceName }, 'device paired');
        send(this.socket, { type: 'pair.ok', deviceId, token });
        return false;
      }
      default:
        this.socket.close(CLOSE_UNAUTHORIZED, 'unauthenticated');
        return false;
    }
  }

  close(): void {
    this.ctx.pairing.release(this.socket);
    if (this.deviceId) this.ctx.sockets.get(this.deviceId)?.delete(this.socket);
  }

  private hello(v: number, token: string | undefined): void {
    if (v !== PROTOCOL_VERSION) {
      send(this.socket, { type: 'error', code: 'version_mismatch' });
      this.socket.close(CLOSE_POLICY, 'version mismatch');
      return;
    }
    const deviceId = token ? this.ctx.devices.verify(token) : null;
    if (!deviceId) {
      send(this.socket, { type: 'auth.failed', reason: token ? 'invalid_token' : 'no_token' });
      return;
    }
    this.deviceId = deviceId;
    let set = this.ctx.sockets.get(deviceId);
    if (!set) this.ctx.sockets.set(deviceId, (set = new Set()));
    set.add(this.socket);
    this.socket.authenticated?.();
    void this.ctx.devices
      .touch(deviceId)
      .catch((err) => this.ctx.log.warn({ err }, 'touch failed'));
    send(this.socket, { type: 'hello.ok', deviceId });
  }
}

/** Removes a device and closes its live sockets (used by the devices screen, 03/07). */
export async function revokeDevice(ctx: AuthContext, deviceId: string): Promise<boolean> {
  const removed = await ctx.devices.revoke(deviceId);
  for (const s of ctx.sockets.get(deviceId) ?? []) s.close(CLOSE_UNAUTHORIZED, 'revoked');
  ctx.sockets.delete(deviceId);
  ctx.answersChanged?.();
  return removed;
}
