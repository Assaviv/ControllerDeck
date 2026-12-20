import dbus from 'dbus-next';
import type { FastifyBaseLogger } from 'fastify';
import { WindowInfo } from '@controllerdeck/protocol';
import type { ContextStore } from '../context/store.js';

export const SHELL_NAME = 'org.controllerdeck.Shell';
export const SHELL_PATH = '/org/controllerdeck/Shell';
export const SHELL_IFACE = 'org.controllerdeck.Shell';

/**
 * The subset of the extension's interface the daemon uses. Passing the XML to
 * `getProxyObject` skips introspection, so the proxy can be built before the
 * extension is running and keeps working across extension restarts.
 */
const SHELL_XML = `
<node>
  <interface name="${SHELL_IFACE}">
    <signal name="ActiveWindowChanged"><arg name="json" type="s"/></signal>
    <method name="GetActiveWindow"><arg name="json" type="s" direction="out"/></method>
    <method name="ListWindows"><arg name="json" type="s" direction="out"/></method>
  </interface>
</node>`;

const DBUS_XML = `
<node>
  <interface name="org.freedesktop.DBus">
    <method name="NameHasOwner">
      <arg type="s" direction="in"/><arg type="b" direction="out"/>
    </method>
    <signal name="NameOwnerChanged">
      <arg type="s"/><arg type="s"/><arg type="s"/>
    </signal>
  </interface>
</node>`;

/** What the client needs from the bus. Faked in unit tests. */
export interface ShellTransport {
  /** Calls `cb` when `org.controllerdeck.Shell` gains or loses its owner. */
  onOwnerChanged(cb: (hasOwner: boolean) => void): void;
  hasOwner(): Promise<boolean>;
  onActiveWindowChanged(cb: (json: string) => void): void;
  getActiveWindow(): Promise<string>;
  /** Fatal bus errors (e.g. the session bus went away). */
  onError(cb: (err: Error) => void): void;
  close(): void;
}

const MAX_TITLE = 1024;

/**
 * Parses the extension's window JSON. Returns `null` for "no focus" (`null`
 * or the `''` error fallback) and `undefined` for anything malformed.
 * The `id` is turned into a string *before* JSON.parse: it is a uint64 and a JS
 * number would silently lose precision above 2^53.
 */
export function parseWindowJson(text: string): WindowInfo | null | undefined {
  if (text.trim() === '' || text.trim() === 'null') return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/("id"\s*:\s*)(\d+)/, '$1"$2"'));
  } catch {
    return undefined;
  }
  if (raw && typeof raw === 'object' && typeof (raw as { title?: unknown }).title === 'string') {
    const r = raw as { title: string };
    if (r.title.length > MAX_TITLE) r.title = r.title.slice(0, MAX_TITLE);
  }
  const parsed = WindowInfo.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

export interface ShellClientOptions {
  store: ContextStore;
  log: Pick<FastifyBaseLogger, 'info' | 'warn'>;
  /** Defaults to the real session bus. */
  transport?: () => Promise<ShellTransport>;
}

/**
 * Follows the GNOME extension over D-Bus and keeps the ContextStore up to date.
 * Never throws: if the bus or the extension is missing, `shellAvailable` is false.
 */
export class ShellClient {
  private transport: ShellTransport | null = null;
  private available = false;
  /** Bumped on every signal/owner change so a slow GetActiveWindow reply can't overwrite newer data. */
  private generation = 0;

  constructor(private readonly opts: ShellClientOptions) {}

  async start(): Promise<void> {
    const { log } = this.opts;
    try {
      const t = await (this.opts.transport ?? createDbusTransport)();
      this.transport = t;
      t.onError((err) => {
        log.warn({ err: err.message }, 'session bus error; shell context disabled');
        this.setUnavailable();
      });
      t.onActiveWindowChanged((json) => {
        this.generation++;
        this.apply(json);
      });
      t.onOwnerChanged((hasOwner) => {
        this.generation++;
        if (hasOwner) void this.refresh();
        else this.setUnavailable();
      });
      // Subscribed first, then checked, so an owner appearing in between isn't missed.
      if (await t.hasOwner()) await this.refresh();
      else log.info('GNOME extension not on the bus; waiting for it');
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'cannot connect to the session bus');
      this.setUnavailable();
    }
  }

  stop(): void {
    this.transport?.close();
    this.transport = null;
  }

  private async refresh(): Promise<void> {
    const t = this.transport;
    if (!t) return;
    const gen = this.generation;
    try {
      const json = await t.getActiveWindow();
      if (gen !== this.generation) return;
      if (!this.available) this.opts.log.info('GNOME extension available');
      this.available = true;
      this.apply(json);
    } catch (err) {
      if (gen !== this.generation) return;
      this.opts.log.warn({ err: (err as Error).message }, 'GetActiveWindow failed');
      this.setUnavailable();
    }
  }

  private apply(json: string): void {
    const win = parseWindowJson(json);
    if (win === undefined) {
      this.opts.log.warn('ignoring malformed ActiveWindowChanged payload');
      return;
    }
    // A signal proves the extension is there, even if we missed NameOwnerChanged.
    this.available = true;
    this.opts.store.update(true, win);
  }

  private setUnavailable(): void {
    if (this.available) this.opts.log.info('GNOME extension went away');
    this.available = false;
    this.opts.store.update(false, null);
  }
}

interface ShellProxy extends dbus.ClientInterface {
  GetActiveWindow(): Promise<string>;
}
interface DBusProxy extends dbus.ClientInterface {
  NameHasOwner(name: string): Promise<boolean>;
}

/** Real transport on the session bus (DBUS_SESSION_BUS_ADDRESS). */
export async function createDbusTransport(
  bus: dbus.MessageBus = dbus.sessionBus(),
): Promise<ShellTransport> {
  const errorCbs: ((err: Error) => void)[] = [];
  // Attach before any await: an unhandled 'error' on the bus would crash the daemon.
  bus.on('error', (err: Error) => errorCbs.forEach((cb) => cb(err)));
  try {
    const dbusObj = await bus.getProxyObject(
      'org.freedesktop.DBus',
      '/org/freedesktop/DBus',
      DBUS_XML,
    );
    const daemon = dbusObj.getInterface<DBusProxy>('org.freedesktop.DBus');
    const shellObj = await bus.getProxyObject(SHELL_NAME, SHELL_PATH, SHELL_XML);
    const shell = shellObj.getInterface<ShellProxy>(SHELL_IFACE);
    return {
      onOwnerChanged: (cb) =>
        daemon.on('NameOwnerChanged', (name: string, _old: string, owner: string) => {
          if (name === SHELL_NAME) cb(owner !== '');
        }),
      hasOwner: () => daemon.NameHasOwner(SHELL_NAME),
      onActiveWindowChanged: (cb) => shell.on('ActiveWindowChanged', cb),
      getActiveWindow: () => shell.GetActiveWindow(),
      onError: (cb) => errorCbs.push(cb),
      close: () => bus.disconnect(),
    };
  } catch (err) {
    bus.disconnect();
    throw err;
  }
}
