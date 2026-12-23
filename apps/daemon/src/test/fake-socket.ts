import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Unix sockets in a folder of their own, in place of $XDG_RUNTIME_DIR. */
export async function fakeRuntimeDir() {
  const dir = await mkdtemp(join(tmpdir(), 'cd-run-'));
  const servers = new Map<Server, Set<Socket>>();
  const listen = async (path: string, onClient: (s: Socket) => void) => {
    const clients = new Set<Socket>();
    const server = createServer({ allowHalfOpen: true }, (s) => {
      clients.add(s);
      s.on('error', () => {}).on('close', () => clients.delete(s));
      onClient(s);
    });
    servers.set(server, clients);
    await new Promise<void>((r) => server.listen(path, r));
    return {
      clients,
      close: async () => {
        clients.forEach((s) => s.destroy());
        await new Promise((r) => server.close(r));
        servers.delete(server);
      },
    };
  };
  return {
    dir,
    listen,
    remove: async () => {
      for (const [server, clients] of servers) {
        clients.forEach((s) => s.destroy());
        server.close();
      }
      await rm(dir, { recursive: true, force: true });
    },
  };
}
