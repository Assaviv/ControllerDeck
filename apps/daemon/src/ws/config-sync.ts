import type { Config, ConfigPut } from '@controllerdeck/protocol';
import type { ConfigStore } from '../config/store.js';
import { send } from './send.js';
import type { DeckSocket } from '../ws/socket.js';

/** Every authenticated socket (the `sockets` map only holds sockets that passed `hello`). */
export function authenticatedSockets(sockets: Map<string, Set<DeckSocket>>): DeckSocket[] {
  return [...sockets.values()].flatMap((set) => [...set]);
}

/**
 * `config.get` / `config.put` for authenticated sockets, and a `config.updated` broadcast on
 * every store change (a put from any client or a hand edit of config.json).
 */
export function createConfigSync(store: ConfigStore, sockets: Map<string, Set<DeckSocket>>) {
  const broadcast = (config: Config) => {
    for (const s of authenticatedSockets(sockets)) send(s, { type: 'config.updated', config });
  };
  store.on('change', broadcast);

  return {
    get(socket: DeckSocket): void {
      send(socket, { type: 'config', config: store.get() });
    },
    async put(msg: ConfigPut, socket: DeckSocket): Promise<void> {
      const r = await store.put(msg.config, msg.expectedRev);
      if (r.ok) send(socket, { type: 'config.ok', rev: r.config.rev });
      else if (r.code === 'conflict') send(socket, { type: 'config.conflict', current: r.current });
      else send(socket, { type: 'config.invalid', error: r.error.slice(0, 500) });
    },
    close(): void {
      store.off('change', broadcast);
    },
  };
}

export type ConfigSync = ReturnType<typeof createConfigSync>;
