import { randomUUID } from 'node:crypto';
import type { PromptResponse } from '@controllerdeck/protocol';
import { CANCELLED, ConnectorError } from '../connectors/define.js';
import { send } from './send.js';
import type { DeckSocket } from '../ws/socket.js';

export const PROMPT_TIMEOUT_MS = 60_000;

interface Pending {
  socket: DeckSocket;
  settle: (text: string | null) => void;
}

/**
 * Prompts on the phone that invoked. Each prompt belongs to one socket: a response from any
 * other socket, or with an unknown id, is ignored. Cancel, timeout and socket close all
 * end the prompt with `ConnectorError('cancelled')`.
 */
export function createPromptBroker(opts: { timeoutMs?: number } = {}) {
  const timeoutMs = opts.timeoutMs ?? PROMPT_TIMEOUT_MS;
  const pending = new Map<string, Pending>();

  const ask = (socket: DeckSocket, title: string, placeholder?: string): Promise<string> =>
    new Promise((resolve, reject) => {
      if (socket.readyState !== socket.OPEN) return reject(new ConnectorError(CANCELLED));
      const promptId = randomUUID();
      const onClose = () => settle(null);
      const timer = setTimeout(() => settle(null), timeoutMs);
      const settle = (text: string | null) => {
        if (!pending.delete(promptId)) return;
        clearTimeout(timer);
        socket.off('close', onClose);
        if (text === null) reject(new ConnectorError(CANCELLED));
        else resolve(text);
      };
      pending.set(promptId, { socket, settle });
      socket.once('close', onClose);
      send(socket, {
        type: 'prompt.request',
        promptId,
        title: title.slice(0, 100),
        placeholder: placeholder?.slice(0, 100),
      });
    });

  const respond = (msg: PromptResponse, socket: DeckSocket): void => {
    const p = pending.get(msg.promptId);
    if (!p || p.socket !== socket) return;
    p.settle(msg.text);
  };

  return {
    ask,
    respond,
    get size() {
      return pending.size;
    },
  };
}

export type PromptBroker = ReturnType<typeof createPromptBroker>;
