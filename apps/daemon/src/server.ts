import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyServerOptions } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { hostOriginGuard } from './security/host-origin.js';
import { configDir as defaultConfigDir, defaultDeckDir, ensureConfigDir } from './paths.js';
import { handleConnection, type ConnectionContext } from './ws/connection.js';
import { DeviceStore } from './auth/devices.js';
import { PairingManager } from './auth/pairing.js';
import { notifyPairingCode } from './auth/notify.js';
import { revokeDevice } from './auth/session.js';
import { createInvoker } from './invoke.js';
import { createContext, loadRegistry, type ConnectorRegistry } from './connectors/index.js';

declare module 'fastify' {
  interface FastifyInstance {
    deck: ConnectionContext & {
      revokeDevice: (deviceId: string) => Promise<boolean>;
      registry: ConnectorRegistry;
    };
  }
}

export interface ServerOptions {
  port: number;
  deckDir?: string;
  /** Defaults to `~/.config/controllerdeck`. */
  configDir?: string;
  /** Defaults to a `notify-send` notification. */
  notify?: (code: string) => Promise<void>;
  logger?: FastifyServerOptions['logger'];
  /** Defaults to every `*.connector.ts` under `src/connectors/`. */
  registry?: ConnectorRegistry;
}

const NO_CACHE = new Set(['index.html', 'sw.js', 'manifest.webmanifest', 'registerSW.js']);

export async function buildServer(opts: ServerOptions) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 64 * 1024 });

  // Register websocket first: its onRequest hook must run before our guard so that a
  // rejected upgrade still gets its raw socket destroyed after the 403.
  await app.register(fastifyWebsocket, { options: { maxPayload: 64 * 1024 } });
  app.addHook('onRequest', hostOriginGuard(opts.port));
  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Content-Security-Policy', "frame-ancestors 'none'");
  });

  const cfgDir = await ensureConfigDir(opts.configDir ?? defaultConfigDir());
  const registry = opts.registry ?? (await loadRegistry());
  const connectorLog = app.log.child({ module: 'connectors' });
  const invoker = createInvoker({
    registry,
    makeCtx: () => createContext({ log: connectorLog }),
  });
  const ctx: ConnectionContext = {
    devices: await DeviceStore.open(join(cfgDir, 'devices.json')),
    pairing: new PairingManager({ notify: opts.notify ?? notifyPairingCode }),
    sockets: new Map(),
    log: app.log,
    invoke: invoker.invoke,
    catalogOptions: invoker.options,
    onAuthenticated: invoker.catalog,
  };
  app.decorate('deck', {
    ...ctx,
    registry,
    revokeDevice: (id: string) => revokeDevice(ctx, id),
  });
  app.get('/ws', { websocket: true }, (socket) => handleConnection(socket, ctx));

  const deckDir = opts.deckDir ?? defaultDeckDir;
  if (existsSync(join(deckDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: deckDir,
      setHeaders: (reply, path) => {
        const file = path.split('/').pop() ?? '';
        if (NO_CACHE.has(file)) reply.header('Cache-Control', 'no-cache');
      },
    });
    // SPA fallback: unknown GET paths get the app shell.
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/ws')) {
        return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
      }
      return reply.code(404).send({ error: 'not_found' });
    });
  } else {
    app.log.warn({ deckDir }, 'deck build not found; run `pnpm -r build`');
    app.get('/', (_req, reply) =>
      reply.code(503).type('text/plain').send('Deck not built. Run `pnpm -r build`.'),
    );
  }

  return app;
}
