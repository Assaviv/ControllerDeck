import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Fastify, { type FastifyServerOptions } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { hostOriginGuard } from './security/host-origin.js';
import { defaultDeckDir } from './paths.js';
import { handleConnection, type ConnectionContext } from './ws/connection.js';
import { DeviceStore } from './auth/devices.js';
import { PairingManager } from './auth/pairing.js';
import { notifyAnswersCode, notifyPairingCode } from './auth/notify.js';
import { revokeDevice } from './auth/session.js';
import { createInvoker } from './invoke.js';
import { createContext, loadRegistry, type ConnectorRegistry } from './connectors/index.js';
import { ConfigStore } from './config/store.js';
import { starterConfig } from './config/starter.js';
import { authenticatedSockets, createConfigSync } from './ws/config-sync.js';
import { createAdmin } from './ws/admin.js';
import type { AdbDeviceInfo, CodePlace, Config, ConfigSettings } from '@controllerdeck/protocol';
import { createPromptBroker, type PromptBroker } from './ws/prompts.js';
import { send } from './ws/send.js';
import { ContextStore } from './context/store.js';
import { gitDirsInConfig } from '@controllerdeck/protocol';
import { defaultStatusProviders, StatusHub, type StatusProvider } from './status/index.js';
import { ClaudeStatus } from './status/claude.js';
import { ClaudeAsks } from './claude/asks.js';
import { createAnswerRight } from './claude/right.js';
import { claudeProjectsDir } from './status/claudeTranscript.js';
import { ClaudeUsage } from './status/claudeUsage.js';
import { loadHookToken, registerClaudeHook } from './hooks/claude.js';
import { createSliderService, type SliderServiceOptions } from './sliders/service.js';
import { InputService } from './input/service.js';
import { BluetoothService } from './bluetooth/service.js';
import { BluetoothSocket } from './bluetooth/socket.js';
import { createPlatform, need, type Platform } from './platform/index.js';

declare module 'fastify' {
  interface FastifyInstance {
    platform: Platform;
    deck: ConnectionContext & {
      revokeDevice: (deviceId: string) => Promise<boolean>;
      registry: ConnectorRegistry;
      /** Pending prompt-on-phone requests (02/04). */
      prompts: PromptBroker;
      context: ContextStore;
      /** Live status-tile values (05/02). */
      status: StatusHub;
      /** Claude Code sessions, fed by `POST /hooks/claude` (05/03). */
      claude: ClaudeStatus;
    };
    /** The config file, synced to clients by `ws/config-sync.ts`. */
    config: ConfigStore;
  }
}

export interface ServerOptions {
  port: number;
  deckDir?: string;
  /** What this PC can do (07/01). Defaults to the one for this system; tests pass a fake. */
  platform?: Platform;
  /** Defaults to `~/.config/controllerdeck`. */
  configDir?: string;
  /** Defaults to a desktop notification, or the daemon's terminal where there is none. */
  notify?: (code: string) => Promise<CodePlace | void>;
  /** Shows the code that lets a phone answer Claude (09/05). Defaults to the same. */
  notifyAnswers?: (code: string, deviceName: string) => Promise<CodePlace | void>;
  logger?: FastifyServerOptions['logger'];
  /** Defaults to every `*.connector.ts` under `src/connectors/`. */
  registry?: ConnectorRegistry;
  /** Prompt-on-phone timeout; defaults to 60s. */
  promptTimeoutMs?: number;
  /** Status-tile providers (05/02). Defaults to the platform's and git. The
   * `claude` (fed by the hook route) and `claude.usage` providers are always added in front. */
  statusProviders?: StatusProvider[];
  /** Finds the `claude` command for the plan usage (09/02); tests pass a fake one. */
  findClaude?: () => string | undefined;
  /** Phones the adb watcher sees, for the status panel (03/07). main.ts wires the watcher. */
  adbDevices?: () => AdbDeviceInfo[] | undefined;
  /** Slider timing (05/04), for tests. */
  sliders?: Pick<SliderServiceOptions, 'scroll'>;
}

const PARTS_SETTLE_MS = 1000;
const PARTS_CHECK_MS = 5000;

const NO_CACHE = new Set(['index.html', 'sw.js', 'manifest.webmanifest', 'registerSW.js']);

export async function buildServer(opts: ServerOptions) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 64 * 1024 });

  // Register websocket first: its onRequest hook must run before our guard so that a
  // rejected upgrade still gets its raw socket destroyed after the 403.
  // 1 MiB: a whole-config `config.put` can outgrow 64 KiB with many pages.
  await app.register(fastifyWebsocket, { options: { maxPayload: 1024 * 1024 } });
  app.addHook('onRequest', hostOriginGuard(opts.port));
  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Content-Security-Policy', "frame-ancestors 'none'");
  });

  // The config's, once it is loaded: loading it already asks the platform what is there.
  let settings: ConfigSettings = {};
  const connectorLog = app.log.child({ module: 'connectors' });
  const platform =
    opts.platform ??
    createPlatform({
      log: connectorLog,
      shellLog: app.log.child({ module: 'shell' }),
      preferredTerminal: () => settings.terminal,
      preferredLocker: () => settings.locker,
    });
  // Fastify runs these hooks last to first, so everything that uses the platform closes before it.
  app.addHook('onClose', async () => platform.close());
  const context = new ContextStore((w) => (platform.apps.ok ? platform.apps.api.nameFor(w) : null));
  const onWindow = context.update.bind(context);
  platform.events.on('window', onWindow);
  app.addHook('onClose', async () => {
    platform.events.off('window', onWindow);
  });
  const cfgDir = opts.configDir ?? platform.paths.configDir();
  await platform.paths.makePrivateDir(cfgDir);
  const registry = opts.registry ?? (await loadRegistry());
  const config = new ConfigStore({
    dir: cfgDir,
    validateAction: registry.validateAction,
    defaults: () =>
      starterConfig(
        undefined,
        (a) => registry.unavailable(a.connector, a.params, platform) === undefined,
      ),
    log: app.log.child({ module: 'config' }),
  });
  settings = (await config.load()).settings;
  config.on('change', (c: Config) => (settings = c.settings));
  await config.watch();
  app.decorate('config', config);
  app.addHook('onClose', () => config.close());

  const prompts = createPromptBroker({ timeoutMs: opts.promptTimeoutMs });
  const invoker = createInvoker({
    registry,
    platform,
    makeCtx: (socket) =>
      createContext({
        log: connectorLog,
        platform,
        promptOnPhone: (title, o) => prompts.ask(socket, title, o?.placeholder),
      }),
    resolveTile: (tileId) => config.resolveTileAction(tileId),
  });

  const sockets: ConnectionContext['sockets'] = new Map();
  // A part came or went. Waiting a moment lets an extension that restarts pass unnoticed, and
  // keeps one that flaps to one catalog per second. Not every part can tell (a tool that was
  // installed, ydotoold that started), so what the phones know is also checked now and then.
  const refreshCatalog = () => invoker.refreshCatalog(authenticatedSockets(sockets));
  let settling: NodeJS.Timeout | undefined;
  const onParts = () => {
    settling ??= setTimeout(() => {
      settling = undefined;
      refreshCatalog();
    }, PARTS_SETTLE_MS);
  };
  platform.events.on('parts', onParts);
  const partsCheck = setInterval(refreshCatalog, PARTS_CHECK_MS);
  partsCheck.unref();
  app.addHook('onClose', async () => {
    platform.events.off('parts', onParts);
    clearTimeout(settling);
    clearInterval(partsCheck);
  });
  const configSync = createConfigSync(config, sockets);
  app.addHook('onClose', async () => configSync.close());
  const statusLog = app.log.child({ module: 'status' });
  const claude = new ClaudeStatus();
  const devices = await DeviceStore.open(join(cfgDir, 'devices.json'));
  const claudeAsks = new ClaudeAsks({
    mayAnswer: (deviceId) => devices.mayAnswerClaude(deviceId),
    canAnyoneAnswer: () =>
      [...sockets].some(([id, open]) => open.size > 0 && devices.mayAnswerClaude(id)),
    onAnswered: ({ deviceId, tool, decision, session, agent, last }) => {
      app.log.info({ deviceId, tool, decision }, 'Claude request answered from a phone');
      if (last) claude.answered(session, agent);
    },
    protectedDirs: [cfgDir, dirname(claudeProjectsDir())],
  });
  // Before the server waits for its open connections.
  app.addHook('preClose', async () => claudeAsks.close());
  registerClaudeHook(app, await loadHookToken(cfgDir), claude, claudeAsks);
  const claudeUsage = new ClaudeUsage({
    findClaude: opts.findClaude ?? (() => platform.paths.findProgram('claude')),
    cwd: join(cfgDir, 'claude-usage'),
    isActive: () => claude.isActive(),
    log: statusLog,
  });
  claude.onTurn = (what) => claudeUsage.turn(what);
  const status = new StatusHub({
    providers: [
      claude.provider(),
      claudeUsage.provider(),
      ...(opts.statusProviders ?? defaultStatusProviders(platform, statusLog)),
    ],
    allowedGitDirs: () => gitDirsInConfig(config.get()),
    log: statusLog,
  });
  // A tile removed from the config takes its git folder's watcher (and permission) with it.
  const revalidateStatus = () => status.revalidate();
  config.on('change', revalidateStatus);
  app.addHook('onClose', async () => {
    config.off('change', revalidateStatus);
    status.close();
    await claudeUsage.close();
  });
  const sliders = createSliderService({
    findTile: (tileId) => config.findTile(tileId),
    settings: () => config.get().settings,
    platform,
    refresh: (key) => status.refresh(key),
    log: app.log.child({ module: 'sliders' }),
    ...opts.sliders,
  });
  app.addHook('onClose', async () => sliders.close());
  const inputLog = app.log.child({ module: 'input' });
  const input = new InputService({
    pointer: () => platform.pointer,
    typeText: async (text) => need(platform.keys).type(text),
    log: inputLog,
  });
  const pointerLost = (reason: string) => void input.reportUnavailable(reason);
  platform.events.on('pointerLost', pointerLost);
  app.addHook('onClose', async () => {
    platform.events.off('pointerLost', pointerLost);
    input.close();
  });
  const ctx: ConnectionContext = {
    devices,
    pairing: new PairingManager({
      notify: opts.notify ?? ((code) => notifyPairingCode(platform, code)),
      limited: (owner) => owner instanceof BluetoothSocket,
    }),
    sockets,
    log: app.log,
    invoke: invoker.invoke,
    catalogOptions: invoker.options,
    // Right after hello.ok: the catalog, then the current active-window context.
    onAuthenticated: (socket) => {
      invoker.catalog(socket);
      send(socket, context.message());
    },
    config: configSync,
    promptResponse: prompts.respond,
    state: status,
    claudeAsks,
    answersChanged: () => claudeAsks.rightChanged(),
    sliders,
    input,
  };
  const bluetooth = new BluetoothService({
    connect: (socket) => handleConnection(socket, ctx),
    isPairing: (socket) => ctx.pairing.isPending(socket),
    log: app.log.child({ module: 'bluetooth' }),
    bluetooth: () => platform.bluetooth,
  });
  const applyBluetooth = () => bluetooth.setEnabled(config.get().settings.bluetooth === true);
  // Only once the port is ours: a second daemon that fails to start never registers anything.
  app.addHook('onListen', async () => {
    applyBluetooth();
    config.on('change', applyBluetooth);
  });
  app.addHook('onClose', async () => {
    config.off('change', applyBluetooth);
    await bluetooth.close();
  });
  ctx.admin = createAdmin({
    auth: ctx,
    config,
    shellAvailable: () => context.available,
    adbDevices: opts.adbDevices,
    platform,
    bluetooth: () => bluetooth.state,
  });

  const admin = ctx.admin;
  ctx.answerRight = createAnswerRight({
    auth: ctx,
    notify: opts.notifyAnswers ?? ((code, name) => notifyAnswersCode(platform, code, name)),
    reply: (socket, deviceId) => admin.devicesList(socket, deviceId),
  });

  // `context` is also broadcast to authenticated sockets on change.
  const broadcastContext = (msg: ReturnType<ContextStore['message']>) => {
    for (const set of ctx.sockets.values()) for (const s of set) send(s, msg);
  };
  context.on('change', broadcastContext);
  app.addHook('onClose', async () => {
    context.off('change', broadcastContext);
  });

  app.decorate('platform', platform);
  app.decorate('deck', {
    ...ctx,
    registry,
    prompts,
    context,
    status,
    claude,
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
