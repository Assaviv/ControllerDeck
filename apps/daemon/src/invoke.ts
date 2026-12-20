import type { WebSocket } from 'ws';
import type { Invoke } from '@controllerdeck/protocol';
import type { Connector, ConnectorContext } from './connectors/define.js';
import { send } from './ws/send.js';

export interface InvokerOptions {
  connectors: Map<string, Connector>;
  ctx: ConnectorContext;
  /** Token bucket per socket: `capacity` burst, refilled at `perSecond`. */
  capacity?: number;
  perSecond?: number;
  now?: () => number;
}

interface Bucket {
  tokens: number;
  at: number;
}

/**
 * Validates and runs an authenticated `invoke`, always answering with `result`.
 * TODO 02-core-connectors/01: accept `invoke{tileId}` and resolve it via
 * `ConfigStore.resolveTileAction` (config/store.ts); unknown tile or no action → ok:false.
 */
export function createInvoker(opts: InvokerOptions) {
  const capacity = opts.capacity ?? 20;
  const perSecond = opts.perSecond ?? 20;
  const now = opts.now ?? Date.now;
  const buckets = new WeakMap<WebSocket, Bucket>();

  const take = (socket: WebSocket): boolean => {
    const t = now();
    const b = buckets.get(socket) ?? { tokens: capacity, at: t };
    b.tokens = Math.min(capacity, b.tokens + ((t - b.at) / 1000) * perSecond);
    b.at = t;
    buckets.set(socket, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  };

  return async (msg: Invoke, socket: WebSocket): Promise<void> => {
    const reply = (ok: boolean, error?: string) =>
      send(socket, { type: 'result', reqId: msg.reqId, ok, error });

    if (!take(socket)) return reply(false, 'rate_limited');
    const connector = opts.connectors.get(msg.connector);
    if (!connector) return reply(false, 'unknown_connector');
    const params = connector.params.safeParse(msg.params);
    if (!params.success) return reply(false, 'invalid_params');
    try {
      await connector.run(params.data, opts.ctx);
      reply(true);
    } catch (err) {
      opts.ctx.log.warn({ err, connector: connector.id }, 'connector failed');
      reply(false, 'failed');
    }
  };
}
