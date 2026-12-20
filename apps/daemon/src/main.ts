import { buildServer } from './server.js';
import { AdbWatcher } from './adb/watcher.js';
import { ContextStore } from './context/store.js';
import { ShellClient } from './dbus/shell.js';

// The host is deliberately not configurable: the daemon must never listen on the LAN.
const HOST = '127.0.0.1';

function readPort(): number {
  const raw = process.env.CONTROLLERDECK_PORT;
  if (!raw) return 7420;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`Invalid CONTROLLERDECK_PORT: ${raw}`);
  }
  return port;
}

async function main() {
  const port = readPort();
  const context = new ContextStore();
  const app = await buildServer({
    port,
    context,
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
  });

  const adb = new AdbWatcher({ port, log: app.log.child({ module: 'adb' }) });
  const shellLog = app.log.child({ module: 'shell' });
  context.on('change', (msg) => shellLog.debug({ context: msg }, 'context changed'));
  const shell = new ShellClient({ store: context, log: shellLog });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    await adb.stop();
    shell.stop();
    await app.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: HOST, port });
  adb.start();
  await shell.start();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
