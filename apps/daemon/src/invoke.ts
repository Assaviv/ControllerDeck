import {
  tileTypeInfos,
  type CatalogEntry,
  type CatalogOptions,
  type Invoke,
  type TileAction,
} from '@controllerdeck/protocol';
import { CANCELLED, ConnectorError, type ConnectorContext } from './connectors/define.js';
import type { ConnectorRegistry } from './connectors/registry.js';
import type { Platform } from './platform/platform.js';
import { send } from './ws/send.js';
import type { DeckSocket } from './ws/socket.js';

export interface InvokerOptions {
  registry: ConnectorRegistry;
  /** Builds the `ctx` for one request; gets the socket so 02/04 can prompt on that phone. */
  makeCtx: (socket: DeckSocket) => ConnectorContext;
  /** Marks the actions of the catalog that can't run now. */
  platform?: Platform;
  /** Looks up a saved tile's action (`ConfigStore.resolveTileAction`). Absent → tiles refused. */
  resolveTile?: (tileId: string) => TileAction | undefined;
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
  const buckets = new WeakMap<DeckSocket, Bucket>();
  return (socket: DeckSocket): boolean => {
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
  // `singleFlight` connectors (flow.sequence) that are running, by tile.
  const running = new Set<string>();

  const invoke = async (msg: Invoke, socket: DeckSocket): Promise<void> => {
    const reply = (ok: boolean, error?: string, output?: string) =>
      send(socket, { type: 'result', reqId: msg.reqId, ok, error, output });

    if (!take(socket)) return reply(false, 'rate_limited');
    let action: { connector: string; params: unknown };
    if (msg.tileId !== undefined) {
      // The action comes from the PC's own config, never from the phone.
      if (!opts.resolveTile) return reply(false, 'tile_actions_unavailable');
      const saved = opts.resolveTile(msg.tileId);
      if (!saved) return reply(false, 'unknown_tile');
      action = saved;
    } else if (msg.connector !== undefined) {
      action = { connector: msg.connector, params: msg.params ?? {} };
    } else {
      return reply(false, 'invalid_params');
    }
    // Re-validated even for saved tiles: the registry may have changed since the save.
    const parsed = opts.registry.parse(action.connector, action.params);
    if (!parsed.ok) return reply(false, parsed.error);
    const ctx = opts.registry.withSteps(opts.makeCtx(socket));
    // Checked again here, because the phone's catalog can be old.
    const missing = opts.registry.unavailable(action.connector, parsed.params, ctx.platform);
    if (missing !== undefined) return reply(false, missing.slice(0, 200));
    // One run per tile. Direct connector invokes (no tile) are keyed by their action.
    const lockKey = !parsed.connector.singleFlight
      ? undefined
      : msg.tileId !== undefined
        ? `tile:${msg.tileId}`
        : `action:${action.connector}:${JSON.stringify(action.params)}`;
    if (lockKey !== undefined) {
      if (running.has(lockKey)) return reply(false, 'busy');
      running.add(lockKey);
    }
    try {
      const r = await parsed.connector.run(parsed.params, ctx);
      reply(true, undefined, r?.output?.slice(0, 65536));
    } catch (err) {
      // The stack stays in the log; the phone gets a short string.
      if (!(err instanceof ConnectorError && err.message === CANCELLED)) {
        ctx.log.warn({ err, connector: parsed.connector.id }, 'connector failed');
      }
      reply(false, userMessage(err));
    } finally {
      if (lockKey !== undefined) running.delete(lockKey);
    }
  };

  const options = async (msg: CatalogOptions, socket: DeckSocket): Promise<void> => {
    const reply = (items: { value: string; label: string; icon?: string }[], error?: string) =>
      send(socket, { type: 'catalog.options.result', reqId: msg.reqId, items, error });
    if (!take(socket)) return reply([], 'rate_limited');
    const r = await opts.registry.options(msg.connector, msg.field, opts.makeCtx(socket), msg.path);
    if (r.ok) reply(r.items);
    else reply([], r.error);
  };

  /** What each socket knows about the actions that can't run. */
  const known = new WeakMap<DeckSocket, string>();
  const reasons = (connectors: CatalogEntry[]) =>
    JSON.stringify(
      connectors.flatMap((c) =>
        c.unavailable || c.unavailableChoices ? [[c.id, c.unavailable, c.unavailableChoices]] : [],
      ),
    );

  const catalog = (socket: DeckSocket): void => {
    const connectors = opts.registry.catalog(opts.platform);
    known.set(socket, reasons(connectors));
    send(socket, { type: 'catalog', connectors, tileTypes: tileTypeInfos() });
  };

  /** Sends the catalog again to those whose copy is wrong about what can run. */
  const refreshCatalog = (sockets: readonly DeckSocket[]): void => {
    if (sockets.length === 0) return;
    const now = reasons(opts.registry.catalog(opts.platform));
    for (const s of sockets) if (known.has(s) && known.get(s) !== now) catalog(s);
  };

  return { invoke, options, catalog, refreshCatalog };
}

export type Invoker = ReturnType<typeof createInvoker>;
