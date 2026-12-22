import { isDeepStrictEqual } from 'node:util';
import {
  GIT_PREFIX,
  stateValueSchema,
  type StateKey,
  type StateSubscribe,
  type StateUnsubscribe,
} from '@controllerdeck/protocol';
import { send } from '../ws/send.js';
import type { DeckSocket } from '../ws/socket.js';

/**
 * A source of live values for some keys. `start` is called once when the first socket
 * subscribes to a key and `stop` when the last one leaves, so a provider never needs its own
 * refcount; it must release everything (timers, children, watchers) in `stop`.
 */
export interface StatusProvider {
  matches(key: StateKey): boolean;
  start(key: StateKey, emit: (value: unknown) => void): void;
  stop(key: StateKey): void;
  /** Read now instead of waiting for the next poll (e.g. right after a slider set it). */
  refresh?(key: StateKey): void;
}

export interface StatusLog {
  warn(obj: object, msg: string): void;
}

export interface StatusHubOptions {
  providers: StatusProvider[];
  /** Git folders a socket may watch: read at subscribe time so a fresh config.put counts. */
  allowedGitDirs: () => Set<string>;
  log: StatusLog;
}

/** Per socket, so one client can't make the daemon run an unbounded number of providers. */
export const MAX_KEYS_PER_SOCKET = 32;

interface Active {
  provider: StatusProvider;
  sockets: Set<DeckSocket>;
  /** Undefined until the provider's first valid emit. */
  value?: { v: unknown };
}

const gitDir = (key: StateKey) =>
  key.startsWith(GIT_PREFIX) ? key.slice(GIT_PREFIX.length) : null;

/** With the PC's time, so the phone can count from the times in a value. */
const sendPatch = (socket: DeckSocket, key: StateKey, value: unknown) =>
  send(socket, { type: 'state.patch', key, value, at: Date.now() });

export class StatusHub {
  private readonly active = new Map<StateKey, Active>();
  private readonly bySocket = new Map<DeckSocket, Set<StateKey>>();

  constructor(private readonly opts: StatusHubOptions) {}

  subscribe(msg: StateSubscribe, socket: DeckSocket): void {
    let mine = this.bySocket.get(socket);
    for (const key of msg.keys) {
      if (mine?.has(key)) continue;
      const dir = gitDir(key);
      if (dir !== null && !this.opts.allowedGitDirs().has(dir)) {
        send(socket, {
          type: 'error',
          code: 'state.forbidden',
          message: `No status tile watches ${dir}`.slice(0, 200),
        });
        continue;
      }
      if ((mine?.size ?? 0) >= MAX_KEYS_PER_SOCKET) {
        send(socket, {
          type: 'error',
          code: 'state.limit',
          message: `At most ${MAX_KEYS_PER_SOCKET} keys per connection`,
        });
        break;
      }
      let entry = this.active.get(key);
      if (!entry) {
        const provider = this.opts.providers.find((p) => p.matches(key));
        if (!provider) {
          send(socket, { type: 'error', code: 'state.unknown', message: key.slice(0, 200) });
          continue;
        }
        entry = { provider, sockets: new Set() };
        this.active.set(key, entry);
        // Registered before start so a provider that emits synchronously reaches this socket.
        entry.sockets.add(socket);
        this.startProvider(key, entry);
      } else {
        entry.sockets.add(socket);
        if (entry.value) sendPatch(socket, key, entry.value.v);
      }
      if (!mine) this.bySocket.set(socket, (mine = new Set()));
      mine.add(key);
    }
  }

  unsubscribe(msg: StateUnsubscribe, socket: DeckSocket): void {
    for (const key of msg.keys) this.leave(socket, key);
  }

  /** The socket closed: drop everything it held. */
  drop(socket: DeckSocket): void {
    for (const key of [...(this.bySocket.get(socket) ?? [])]) this.leave(socket, key);
    this.bySocket.delete(socket);
  }

  /** Call when the config changes: git folders no longer named by a tile lose their watchers. */
  revalidate(): void {
    const allowed = this.opts.allowedGitDirs();
    for (const [key, entry] of [...this.active]) {
      const dir = gitDir(key);
      if (dir === null || allowed.has(dir)) continue;
      for (const s of [...entry.sockets]) this.leave(s, key);
    }
  }

  /** Asks a running provider for a fresh value now (no-op when nobody is subscribed). */
  refresh(key: StateKey): void {
    const entry = this.active.get(key);
    try {
      entry?.provider.refresh?.(key);
    } catch (err) {
      this.opts.log.warn({ key, err }, 'status provider failed to refresh');
    }
  }

  close(): void {
    for (const socket of [...this.bySocket.keys()]) this.drop(socket);
  }

  /** Keys with a running provider (for tests and debugging). */
  activeKeys(): StateKey[] {
    return [...this.active.keys()];
  }

  private startProvider(key: StateKey, entry: Active): void {
    const schema = stateValueSchema(key);
    // Bound to this entry: a late emit after stop (or after a restart) is ignored.
    const emit = (value: unknown) => {
      if (this.active.get(key) !== entry) return;
      const parsed = schema.safeParse(value);
      if (!parsed.success) {
        this.opts.log.warn(
          { key, issues: parsed.error.issues },
          'status provider emitted a bad value',
        );
        return;
      }
      if (entry.value && isDeepStrictEqual(entry.value.v, parsed.data)) return;
      entry.value = { v: parsed.data };
      for (const s of entry.sockets) sendPatch(s, key, parsed.data);
    };
    try {
      entry.provider.start(key, emit);
    } catch (err) {
      this.opts.log.warn({ key, err }, 'status provider failed to start');
    }
  }

  private leave(socket: DeckSocket, key: StateKey): void {
    const mine = this.bySocket.get(socket);
    if (!mine?.delete(key)) return;
    if (mine.size === 0) this.bySocket.delete(socket);
    const entry = this.active.get(key);
    if (!entry) return;
    entry.sockets.delete(socket);
    if (entry.sockets.size > 0) return;
    this.active.delete(key);
    try {
      entry.provider.stop(key);
    } catch (err) {
      this.opts.log.warn({ key, err }, 'status provider failed to stop');
    }
  }
}
