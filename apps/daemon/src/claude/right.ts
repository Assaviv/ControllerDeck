import type { ClaudeAnswersConfirm, ClaudeAnswersOff, CodePlace } from '@controllerdeck/protocol';
import { PairingManager, type PairError } from '../auth/pairing.js';
import type { AuthContext } from '../auth/session.js';
import { send } from '../ws/send.js';
import type { DeckSocket } from '../ws/socket.js';

/** The pairing screen listens for the pairing codes' errors, so these have names of their own. */
const errorCode = (e: PairError) => `answers_${e.replace('pair_', '')}`;

/**
 * Turning "Answer from this phone" on and off (09/05). On needs the 6-digit code shown on the
 * PC, with the limits of pairing, and wrong codes count across connections and requests. The
 * right goes to the device of the connection that asked for the code, never to another one.
 */
export function createAnswerRight(opts: {
  auth: AuthContext;
  notify: (code: string, deviceName: string) => Promise<CodePlace | void>;
  /** Sends the device list, which has the right in it. */
  reply: (socket: DeckSocket, deviceId: string) => void;
  now?: () => number;
}) {
  const { auth } = opts;
  let showFor = '';
  const codes = new PairingManager({
    notify: (code) => opts.notify(code, showFor),
    now: opts.now,
    limited: () => true,
  });

  return {
    async request(socket: DeckSocket, deviceId: string): Promise<void> {
      const device = auth.devices.list().find((d) => d.deviceId === deviceId);
      if (!device) return;
      showFor = device.name;
      const r = await codes.request(device.name, socket);
      if (!r.ok) send(socket, { type: 'error', code: errorCode(r.error) });
      else if (r.terminal) send(socket, { type: 'code.shown', where: 'terminal' });
    },

    async confirm(msg: ClaudeAnswersConfirm, socket: DeckSocket, deviceId: string): Promise<void> {
      const r = codes.confirm(msg.code, socket);
      if (!r.ok) {
        send(socket, {
          type: 'error',
          code: errorCode(r.error),
          message: r.attemptsLeft !== undefined ? `${r.attemptsLeft} attempts left` : undefined,
        });
        return;
      }
      if (!(await auth.devices.setClaudeAnswers(deviceId, true))) return;
      auth.log.info({ deviceId }, 'device may answer Claude');
      auth.answersChanged?.();
      opts.reply(socket, deviceId);
    },

    async off(msg: ClaudeAnswersOff, socket: DeckSocket, by: string): Promise<void> {
      if (!(await auth.devices.setClaudeAnswers(msg.deviceId, false))) {
        send(socket, { type: 'error', code: 'unknown_device' });
        return;
      }
      auth.log.info({ deviceId: msg.deviceId, by }, 'device may no longer answer Claude');
      auth.answersChanged?.();
      opts.reply(socket, by);
    },

    /** The connection is gone, and its code with it. */
    release(socket: DeckSocket): void {
      codes.release(socket);
    },
  };
}

export type AnswerRight = ReturnType<typeof createAnswerRight>;
