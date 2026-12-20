import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyServerOptions } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { hostOriginGuard } from './security/host-origin.js';
import { defaultDeckDir } from './paths.js';
import { handleConnection } from './ws/connection.js';

export interface ServerOptions {
  port: number;
  deckDir?: string;
  logger?: FastifyServerOptions['logger'];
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

  app.get('/ws', { websocket: true }, (socket, req) => handleConnection(socket, req.log));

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
