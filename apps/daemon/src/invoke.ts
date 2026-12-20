import type { WebSocket } from 'ws';
import type { CatalogOptions, Invoke } from '@controllerdeck/protocol';
import { ConnectorError, type ConnectorContext } from './connectors/define.js';
import type { ConnectorRegistry } from './connectors/registry.js';
import { send } from './ws/send.js';

export interface InvokerOptions {
  registry: ConnectorRegistry;
  /** Builds the `ctx` for one request; gets the socket so 02/04 can prompt on that phone. */
  makeCtx: (socket: WebSocket) => ConnectorContext;
  /** Token bucket per socket: `capacity` burst, refilled at `perSecond`. */
  capacity?: number;
  perSecond?: number;
  now?: () => number;
}

interface Bucket {
  tokens: number;
  at: number;
}

/** Per-socket token bucket. Returns false when the socket is over its budget. */
export function createRateLimiter(capacity = 20, perSecond = 20, now: () => number = Date.now) {
  const buckets = new WeakMap<WebSocket, Bucket>();
  return (socket: WebSocket): boolean => {
    const t = now();
    const b = buckets.get(socket) ?? { tokens: capacity, at: t };
    b.tokens = Math.min(capacity, b.tokens + ((t - b.at) / 1000) * perSecond);
    b.at = t;
    buckets.set(socket, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  };
}

const userMessage = (err: unknown) =>
  err instanceof ConnectorError ? err.message.slice(0, 200) || 'failed' : 'failed';

/**
 * Handlers for authenticated app messages. `invoke` and `catalog.options` share one rate
 * limit per socket and always get exactly one answer.
 */
export function createInvoker(opts: InvokerOptions) {
  const take = createRateLimiter(opts.capacity, opts.perSecond, opts.now);

  const invoke = async (msg: Invoke, socket: WebSocket): Promise<void> => {
    const reply = (ok: boolean, error?: string, output?: string) =>
      send(socket, { type: 'result', reqId: msg.reqId, ok, error, output });

    if (!take(socket)) return reply(false, 'rate_limited');
    // Extension point for 03/01: resolve the tile's {connector, params} from the config.
    if (msg.tileId !== undefined || msg.connector === undefined) {
      return reply(false, 'tile_actions_unavailable');
    }
    const parsed = opts.registry.parse(msg.connector, msg.params ?? {});
    if (!parsed.ok) return reply(false, parsed.error);
    const ctx = opts.makeCtx(socket);
    try {
      const r = await parsed.connector.run(parsed.params, ctx);
      reply(true, undefined, r?.output?.slice(0, 65536));
    } catch (err) {
      // The stack stays in the log; the phone gets a short string.
      ctx.log.warn({ err, connector: parsed.connector.id }, 'connector failed');
      reply(false, userMessage(err));
    }
  };

  const options = async (msg: CatalogOptions, socket: WebSocket): Promise<void> => {
    const reply = (items: { value: string; label: string; icon?: string }[], error?: string) =>
      send(socket, { type: 'catalog.options.result', reqId: msg.reqId, items, error });
    if (!take(socket)) return reply([], 'rate_limited');
    const r = await opts.registry.options(msg.connector, msg.field, opts.makeCtx(socket));
    if (r.ok) reply(r.items);
    else reply([], r.error);
  };

  const catalog = (socket: WebSocket): void =>
    send(socket, { type: 'catalog', connectors: opts.registry.catalog() });

  return { invoke, options, catalog };
}

export type Invoker = ReturnType<typeof createInvoker>;
