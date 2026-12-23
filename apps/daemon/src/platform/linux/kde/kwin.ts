import { randomBytes } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import type { Duplex } from 'node:stream';
import { join } from 'node:path';
import dbus from 'dbus-next';
import type { LinuxDeps } from '../index.js';
import { makePrivateDir } from '../paths.js';
import { commandScript, DAEMON_NAME, DAEMON_PATH, watcherScript, type Command } from './scripts.js';

// The connection to KWin (07/03). KWin can't be asked anything directly, but it loads scripts over
// D-Bus and a script can call us back. One script stays loaded and reports the focused window;
// every command is a script of its own that is loaded, run and unloaded.

const KWIN = 'org.kde.KWin';
const DBUS = 'org.freedesktop.DBus';
/** KWin has the lock screen too. */
const SCREEN_SAVER = 'org.freedesktop.ScreenSaver';
/**
 * The names our scripts have in KWin. They are always the same, so whatever a killed daemon left
 * behind is found again, and nothing of the user's is ever touched.
 */
const WATCHER = 'controllerdeck-watcher';
const COMMAND = 'controllerdeck-command';
/** See `load`. */
const TRIES = 5;
const nameOf = (base: string, n: number) => (n === 0 ? base : `${base}-${n}`);

/** KWin answers within a few milliseconds. */
const ANSWER_MS = 3000;
/** Enough for the 200 windows that the list stops at, with the longest titles. */
const MAX_REPORT = 1024 * 1024;
const RETRY_MS = 1000;
const MAX_RETRY_MS = 10_000;

export const NOT_RUNNING = 'KWin is not running';
export const NO_ANSWER = 'KWin does not answer';
export const TOO_OLD = 'Window actions need Plasma 6';
export const TAKEN = 'Another ControllerDeck is running';
export const LOCKED = 'The PC is locked';

/** Its message is for the phone. */
export class Unavailable extends Error {}

export interface KWinOptions {
  /** KWin is there and reports (`raw`: its focused window), or not. */
  onWindow: (available: boolean, raw: unknown) => void;
  log: LinuxDeps['log'];
  bus?: () => dbus.MessageBus;
  runtimeDir?: string;
  /** How long KWin may take to answer. */
  answerMs?: number;
}

/** One connection to the bus. A new one is made after an error. */
interface Link {
  bus: dbus.MessageBus;
  answerMs: number;
  /** KWin's own address on the bus. Only it may report. */
  kwin?: string;
  /** We are told when KWin starts and ends, and when the screen is locked. */
  watching?: boolean;
  /** We have `DAEMON_NAME`, so the scripts with our names are ours. */
  owner?: boolean;
}

export class KWinClient {
  private problem: string | undefined = NOT_RUNNING;
  /** Like on GNOME, whose lock screen turns the extension off. */
  private locked = false;
  private link?: Link;
  private watcherToken?: string;
  /** The watcher's last report. */
  private seen: unknown;
  private answer?: { token: string; done: (value: unknown) => void };
  /** Scripts go one after the other: at most the watcher and one command are in KWin. */
  private queue: Promise<unknown> = Promise.resolve();
  private retry?: NodeJS.Timeout;
  private retryMs = RETRY_MS;
  private stopped = false;
  private readonly dir: string;

  constructor(private readonly opts: KWinOptions) {
    const runtime =
      opts.runtimeDir ?? process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.()}`;
    this.dir = join(runtime, 'controllerdeck', 'kwin');
  }

  /** Why it isn't available, for the phone. */
  get reason(): string | undefined {
    return this.problem ?? (this.locked ? LOCKED : undefined);
  }

  get available(): boolean {
    return this.reason === undefined;
  }

  private tell(): void {
    const window = (this.seen as { window?: unknown } | null)?.window ?? null;
    this.opts.onWindow(this.available, this.available ? window : null);
  }

  /** Never throws. Without KWin it waits for it. */
  start(): Promise<void> {
    return this.attach();
  }

  /** Leaves nothing of ours in KWin. */
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.retry);
    const { link } = this;
    if (!link) return;
    if (link.kwin && link.owner) await this.enqueue(() => this.clean(link)).catch(() => {});
    this.drop(link);
  }

  /** What the command answered. Throws when KWin doesn't, or can't do it. */
  async run(command: Command): Promise<unknown> {
    const token = newToken();
    const script = commandScript(token, command);
    if (!script) return false;
    const { link } = this;
    if (!link || !this.available) throw new Unavailable(this.reason);
    return new Promise((resolve, reject) => {
      this.enqueue(async () => {
        // It may have gone while this one waited for the others.
        if (!this.available) throw new Unavailable(this.reason);
        try {
          // Resolves the command before the script is unloaded, which nobody has to wait for.
          await this.load(link, COMMAND, script, token, (value) => {
            const { result, error } = (value ?? {}) as { result?: unknown; error?: unknown };
            if (result === undefined)
              reject(new Error(`KWin script: ${String(error).slice(0, 200)}`));
            else resolve(result);
          });
        } catch (err) {
          reject(err as Error);
          throw err;
        } finally {
          await this.unload(link, COMMAND);
        }
      }).catch((err: Error) => {
        reject(err);
        if (err instanceof Unavailable && !this.problem) this.lost(link, err.message);
      });
    });
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    const next = this.queue.then(job);
    this.queue = next.catch(() => {});
    return next;
  }

  private connect(): Link {
    const bus = (this.opts.bus ?? dbus.sessionBus)();
    const link: Link = { bus, answerMs: this.opts.answerMs ?? ANSWER_MS };
    const broken = (err?: Error) => {
      if (this.link !== link) return;
      this.opts.log.warn({ err: err?.message }, 'session bus error; no window actions');
      this.drop(link);
      this.lost(link, NO_ANSWER);
    };
    // Before any await: an unhandled 'error' would end the daemon.
    bus.on('error', broken);
    guardStream(bus, broken);
    bus.on('message', (m: dbus.Message) => {
      const [name, , owner] = (m.body ?? []) as unknown[];
      if (m.type !== dbus.MessageType.SIGNAL || this.link !== link) return;
      if (m.sender === link.kwin && m.interface === SCREEN_SAVER && m.member === 'ActiveChanged') {
        this.locked = name === true;
        if (!this.problem) this.tell();
      }
      if (m.sender !== DBUS) return;
      if (m.member !== 'NameOwnerChanged' || name !== KWIN) return;
      // It started, was replaced or ended. Whatever was loaded is gone with it.
      link.kwin = undefined;
      this.watcherToken = undefined;
      if (owner) void this.attach();
      else this.lost(link, NOT_RUNNING);
    });
    // `addMethodHandler` is missing in the library's types.
    (
      bus as unknown as { addMethodHandler(f: (m: dbus.Message) => boolean): void }
    ).addMethodHandler((m) => this.onCall(link, m));
    return link;
  }

  /**
   * Any program of this user can call this. Only KWin itself, with the token of a script that we
   * are waiting for, gets further, and all it can give us is a value for windows.ts to check.
   * The answer is the same for everybody.
   */
  private onCall(link: Link, m: dbus.Message): boolean {
    if (m.interface !== DAEMON_NAME || m.path !== DAEMON_PATH || m.member !== 'Report')
      return false;
    link.bus.send(dbus.Message.newMethodReturn(m, '', []));
    if (!link.kwin || m.sender !== link.kwin || m.signature !== 'ss') return true;
    const [token, json] = m.body as [string, string];
    // A token is good for one answer, so a late one can't be taken for the next command's.
    const waiting = this.answer?.token === token ? this.answer : undefined;
    const watcher = token === this.watcherToken;
    if ((!waiting && !watcher) || json.length > MAX_REPORT) return true;
    let value: unknown;
    try {
      value = JSON.parse(json);
    } catch {
      return true;
    }
    if (watcher) this.seen = value;
    if (waiting) {
      this.answer = undefined;
      waiting.done(value);
    } else if (this.available) {
      this.tell();
    }
    return true;
  }

  /** Finds KWin and loads the watcher. Tries again later when that fails. */
  private async attach(): Promise<void> {
    clearTimeout(this.retry);
    if (this.stopped) return;
    let link: Link | undefined;
    try {
      const current = (link = this.link ??= this.connect());
      await this.enqueue(() => this.loadWatcher(current));
      this.retryMs = RETRY_MS;
    } catch (err) {
      this.opts.log.info({ err: (err as Error).message }, 'KWin is not available');
      this.lost(link, err instanceof Unavailable ? err.message : NO_ANSWER);
    }
  }

  private async loadWatcher(link: Link): Promise<void> {
    if (this.link !== link || this.watcherToken) return;
    if (!link.watching) {
      for (const match of [
        `sender='${DBUS}',member='NameOwnerChanged',arg0='${KWIN}'`,
        `interface='${SCREEN_SAVER}',member='ActiveChanged'`,
      ]) {
        const args = [`type='signal',${match}`];
        await call(link, DBUS, '/org/freedesktop/DBus', DBUS, 'AddMatch', 's', args);
      }
      link.watching = true;
    }
    link.kwin = await call(link, DBUS, '/org/freedesktop/DBus', DBUS, 'GetNameOwner', 's', [
      KWIN,
    ]).then(
      ([owner]) => String(owner),
      () => undefined,
    );
    if (!link.kwin) throw new Unavailable(NOT_RUNNING);
    // Who has the name has KWin: a second daemon must not unload the scripts of the first.
    const got = await link.bus.requestName(DAEMON_NAME, dbus.NameFlag.DO_NOT_QUEUE);
    if (
      got !== dbus.RequestNameReply.PRIMARY_OWNER &&
      got !== dbus.RequestNameReply.ALREADY_OWNER
    ) {
      throw new Unavailable(TAKEN);
    }
    link.owner = true;
    await this.clean(link);
    await makePrivateDir(join(this.dir, '..'));
    await makePrivateDir(this.dir);
    this.locked = await call(link, link.kwin, '/ScreenSaver', SCREEN_SAVER, 'GetActive').then(
      ([locked]) => locked === true,
      () => false,
    );
    const token = (this.watcherToken = newToken());
    await this.load(link, WATCHER, watcherScript(token), token, () => {});
    const { error } = (this.seen ?? {}) as { error?: unknown };
    if (error !== undefined) {
      this.opts.log.warn({ err: String(error).slice(0, 200) }, 'KWin script failed');
      await this.unload(link, WATCHER);
      throw new Unavailable(TOO_OLD);
    }
    if (this.link !== link || !link.kwin) throw new Unavailable(NOT_RUNNING);
    this.problem = undefined;
    this.opts.log.info('KWin available');
    this.tell();
  }

  /**
   * Loads and runs a script; `done` gets its first report. KWin answers `run` after the script's
   * report. When there was none, another script ran: KWin numbers a script by how many are loaded,
   * so after one was unloaded two can have the same number. Ours then stays until one more has a
   * number of its own.
   */
  private async load(
    link: Link,
    base: string,
    script: string,
    token: string,
    done: (value: unknown) => void,
  ): Promise<void> {
    let answered = false;
    this.answer = {
      token,
      done: (value) => {
        answered = true;
        done(value);
      },
    };
    try {
      for (let n = 0; n < TRIES && !answered; n++) {
        const name = nameOf(base, n);
        const file = join(this.dir, `${name}.js`);
        await writeFile(file, script, { mode: 0o600 });
        try {
          const [id] = await this.kwin(link, '/Scripting', 'Scripting', 'loadScript', 'ss', [
            file,
            name,
          ]);
          if (Number(id) < 0) continue; // One with this name is still there.
          await this.kwin(link, `/Scripting/Script${Number(id)}`, 'Script', 'run');
        } finally {
          await rm(file, { force: true });
        }
      }
      if (!answered) throw new Unavailable(NO_ANSWER);
    } finally {
      this.answer = undefined;
    }
  }

  private async unload(link: Link, base: string): Promise<void> {
    for (let n = 0; n < TRIES; n++) {
      await this.kwin(link, '/Scripting', 'Scripting', 'unloadScript', 's', [nameOf(base, n)]);
    }
  }

  /** What we have in KWin now, or a daemon that was killed had. */
  private async clean(link: Link): Promise<void> {
    await this.unload(link, WATCHER);
    await this.unload(link, COMMAND);
    await rm(this.dir, { recursive: true, force: true });
  }

  private async kwin(
    link: Link,
    path: string,
    iface: 'Scripting' | 'Script',
    member: string,
    signature = '',
    body: unknown[] = [],
  ): Promise<unknown[]> {
    if (!link.kwin) throw new Unavailable(NOT_RUNNING);
    return call(link, link.kwin, path, `org.kde.kwin.${iface}`, member, signature, body);
  }

  private drop(link: Link): void {
    if (this.link === link) this.link = undefined;
    link.kwin = undefined;
    this.watcherToken = undefined;
    link.bus.disconnect();
  }

  private lost(link: Link | undefined, reason: string): void {
    if (this.stopped || (this.link && this.link !== link)) return;
    this.watcherToken = undefined;
    this.problem = reason;
    this.tell();
    clearTimeout(this.retry);
    // KWin's start is a signal; everything else has to be tried again.
    if (reason === NOT_RUNNING && this.link) return;
    this.retry = setTimeout(() => void this.attach(), this.retryMs);
    this.retry.unref();
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }
}

const newToken = () => randomBytes(16).toString('hex');

/** A method call with a time limit; the library has none. */
async function call(
  { bus, answerMs }: Pick<Link, 'bus' | 'answerMs'>,
  destination: string,
  path: string,
  iface: string,
  member: string,
  signature = '',
  body: unknown[] = [],
): Promise<unknown[]> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Unavailable(NO_ANSWER)), answerMs);
  });
  try {
    const m = new dbus.Message({ destination, path, interface: iface, member, signature, body });
    return ((await Promise.race([bus.call(m), late]))?.body ?? []) as unknown[];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The library reads messages in a listener on its socket, and throws there when one is broken
 * (a file handle that isn't there). Any program could send such a message and end the daemon, so
 * that error ends only this connection.
 */
function guardStream(bus: dbus.MessageBus, broken: (err?: Error) => void): void {
  const { stream } = (bus as unknown as { _connection: { stream: Duplex } })._connection;
  const emit = stream.emit.bind(stream) as (event: string, ...args: unknown[]) => boolean;
  stream.emit = (event: string, ...args: unknown[]) => {
    try {
      return emit(event, ...args);
    } catch (err) {
      broken(err as Error);
      return true;
    }
  };
  stream.on('close', () => broken());
}
