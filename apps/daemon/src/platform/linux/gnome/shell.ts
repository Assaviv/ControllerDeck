import dbus from 'dbus-next';
import type { FastifyBaseLogger } from 'fastify';
import { WindowInfo } from '@controllerdeck/protocol';
import type { WindowActionName, Windows } from '../../platform.js';
import { guardStream } from '../bus-guard.js';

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
    <method name="FocusWindow">
      <arg name="id" type="t" direction="in"/><arg name="ok" type="b" direction="out"/>
    </method>
    <method name="FocusApp">
      <arg name="appId" type="s" direction="in"/><arg name="ok" type="b" direction="out"/>
    </method>
    <method name="CycleApp">
      <arg name="appId" type="s" direction="in"/><arg name="ok" type="b" direction="out"/>
    </method>
    <method name="MoveToWorkspace">
      <arg name="id" type="t" direction="in"/><arg name="ws" type="i" direction="in"/>
      <arg name="ok" type="b" direction="out"/>
    </method>
    <method name="SwitchWorkspace">
      <arg name="ws" type="i" direction="in"/><arg name="ok" type="b" direction="out"/>
    </method>
    <method name="WindowAction">
      <arg name="id" type="t" direction="in"/><arg name="action" type="s" direction="in"/>
      <arg name="ok" type="b" direction="out"/>
    </method>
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

/** Extension methods that return `ok: boolean`. Window ids are passed as bigint (D-Bus `t`). */
export interface ShellCalls {
  FocusWindow: [id: bigint];
  FocusApp: [appId: string];
  CycleApp: [appId: string];
  MoveToWorkspace: [id: bigint, ws: number];
  SwitchWorkspace: [ws: number];
  WindowAction: [id: bigint, action: string];
}

/** What the client needs from the bus. Faked in unit tests. */
export interface ShellTransport {
  /** Calls `cb` when `org.controllerdeck.Shell` gains or loses its owner. */
  onOwnerChanged(cb: (hasOwner: boolean) => void): void;
  hasOwner(): Promise<boolean>;
  onActiveWindowChanged(cb: (json: string) => void): void;
  getActiveWindow(): Promise<string>;
  listWindows(): Promise<string>;
  /** Calls one of the extension's action methods; resolves to its `ok`. */
  call<M extends keyof ShellCalls>(method: M, ...args: ShellCalls[M]): Promise<boolean>;
  /** Fatal bus errors (e.g. the session bus went away). */
  onError(cb: (err: Error) => void): void;
  close(): void;
}

const MAX_TITLE = 1024;
const RETRY_MS = 1000;
const MAX_RETRY_MS = 60_000;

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
    raw = JSON.parse(quoteIds(text));
  } catch {
    return undefined;
  }
  return toWindowInfo(raw);
}

/** Parses `ListWindows` JSON (an array of windows). Malformed entries are dropped. */
export function parseWindowListJson(text: string): WindowInfo[] | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(quoteIds(text));
  } catch {
    return undefined;
  }
  if (!Array.isArray(raw)) return undefined;
  return raw.map(toWindowInfo).filter((w): w is WindowInfo => w !== undefined && w !== null);
}

/** Turns every numeric `"id": 123` into `"id": "123"` so uint64 ids survive JSON.parse. */
const quoteIds = (text: string) => text.replace(/("id"\s*:\s*)(\d+)/g, '$1"$2"');

function toWindowInfo(raw: unknown): WindowInfo | undefined {
  if (raw && typeof raw === 'object' && typeof (raw as { title?: unknown }).title === 'string') {
    const r = raw as { title: string };
    if (r.title.length > MAX_TITLE) r.title = r.title.slice(0, MAX_TITLE);
  }
  const parsed = WindowInfo.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/** `Windows` on the bus. Methods throw when the call fails (e.g. the extension went away). */
export interface ShellApi extends Windows {
  /** True while the extension is on the bus. */
  readonly available: boolean;
}

export interface ShellClientOptions {
  /** Gets every change: the extension's presence and the focused window. */
  store: { update(available: boolean, window: WindowInfo | null): void };
  log: Pick<FastifyBaseLogger, 'info' | 'warn'>;
  /** Defaults to the real session bus. */
  transport?: () => Promise<ShellTransport>;
}

/**
 * Follows the GNOME extension over D-Bus and keeps `store` up to date.
 * Never throws: if the bus or the extension is missing, `shellAvailable` is false. A lost
 * connection to the bus is made again.
 */
export class ShellClient implements ShellApi {
  private transport: ShellTransport | null = null;
  private onBus = false;
  /** Bumped on every signal/owner change so a slow GetActiveWindow reply can't overwrite newer data. */
  private generation = 0;
  private retry?: NodeJS.Timeout;
  private retryMs = RETRY_MS;
  private stopped = false;

  constructor(private readonly opts: ShellClientOptions) {}

  async start(): Promise<void> {
    const { log } = this.opts;
    try {
      const t = await (this.opts.transport ?? createDbusTransport)();
      if (this.stopped) return t.close();
      this.transport = t;
      t.onError((err) => {
        if (this.transport !== t) return;
        log.warn({ err: err.message }, 'session bus error; connecting again');
        this.reconnect();
      });
      t.onActiveWindowChanged((json) => {
        if (this.transport !== t) return;
        this.generation++;
        this.apply(json);
      });
      t.onOwnerChanged((hasOwner) => {
        if (this.transport !== t) return;
        this.generation++;
        if (hasOwner) void this.refresh();
        else this.setUnavailable();
      });
      // Subscribed first, then checked, so an owner appearing in between isn't missed.
      const hasOwner = await t.hasOwner();
      if (this.transport !== t) return;
      this.retryMs = RETRY_MS;
      if (hasOwner) await this.refresh();
      else log.info('GNOME extension not on the bus; waiting for it');
    } catch (err) {
      // `onError` may have started a new attempt already.
      if (this.stopped || this.retry) return;
      log.warn({ err: (err as Error).message }, 'cannot connect to the session bus');
      this.reconnect();
    }
  }

  private reconnect(): void {
    this.transport?.close();
    this.transport = null;
    this.generation++;
    this.setUnavailable();
    clearTimeout(this.retry);
    this.retry = setTimeout(() => {
      this.retry = undefined;
      void this.start();
    }, this.retryMs).unref();
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retry);
    this.transport?.close();
    this.transport = null;
  }

  get available(): boolean {
    return this.onBus;
  }

  async activeWindow(): Promise<WindowInfo | null> {
    const win = parseWindowJson(await this.t().getActiveWindow());
    if (win === undefined) throw new Error('malformed GetActiveWindow reply');
    return win;
  }

  async listWindows(): Promise<WindowInfo[]> {
    const list = parseWindowListJson(await this.t().listWindows());
    if (list === undefined) throw new Error('malformed ListWindows reply');
    return list;
  }

  focusWindow(id: string) {
    return this.t().call('FocusWindow', windowId(id));
  }
  focusApp(appId: string) {
    return this.t().call('FocusApp', appId);
  }
  cycleApp(appId: string) {
    return this.t().call('CycleApp', appId);
  }
  moveToWorkspace(id: string, ws: number) {
    return this.t().call('MoveToWorkspace', windowId(id), ws);
  }
  switchWorkspace(ws: number) {
    return this.t().call('SwitchWorkspace', ws);
  }
  windowAction(id: string, action: WindowActionName) {
    return this.t().call('WindowAction', windowId(id), action);
  }

  private t(): ShellTransport {
    if (!this.transport) throw new Error('shell client not started');
    return this.transport;
  }

  private async refresh(): Promise<void> {
    const t = this.transport;
    if (!t) return;
    const gen = this.generation;
    try {
      const json = await t.getActiveWindow();
      if (gen !== this.generation) return;
      if (!this.onBus) this.opts.log.info('GNOME extension available');
      this.onBus = true;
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
    this.onBus = true;
    this.opts.store.update(true, win);
  }

  private setUnavailable(): void {
    if (this.onBus) this.opts.log.info('GNOME extension went away');
    this.onBus = false;
    this.opts.store.update(false, null);
  }
}

/** Window ids are uint64: decimal string → bigint, never through a JS number. */
function windowId(id: string): bigint {
  if (!/^\d{1,20}$/.test(id)) throw new Error('bad window id');
  return BigInt(id);
}

type ShellProxy = dbus.ClientInterface & {
  GetActiveWindow(): Promise<string>;
  ListWindows(): Promise<string>;
} & { [M in keyof ShellCalls]: (...args: ShellCalls[M]) => Promise<boolean> };
interface DBusProxy extends dbus.ClientInterface {
  NameHasOwner(name: string): Promise<boolean>;
}

/** Real transport on the session bus (DBUS_SESSION_BUS_ADDRESS). */
export async function createDbusTransport(
  bus: dbus.MessageBus = dbus.sessionBus(),
): Promise<ShellTransport> {
  const errorCbs: ((err: Error) => void)[] = [];
  /** Calls without an answer yet. The library leaves them waiting when the connection ends. */
  const waiting = new Set<(err: Error) => void>();
  const live = <T>(call: Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      waiting.add(reject);
      void call.then(resolve, reject).finally(() => waiting.delete(reject));
    });
  const broken = (err = new Error('session bus closed')) => {
    errorCbs.forEach((cb) => cb(err));
    waiting.forEach((reject) => reject(err));
  };
  // Attach before any await: an unhandled 'error' on the bus would crash the daemon.
  bus.on('error', broken);
  guardStream(bus, broken);
  try {
    const dbusObj = await live(
      bus.getProxyObject('org.freedesktop.DBus', '/org/freedesktop/DBus', DBUS_XML),
    );
    const daemon = dbusObj.getInterface<DBusProxy>('org.freedesktop.DBus');
    const shellObj = await live(bus.getProxyObject(SHELL_NAME, SHELL_PATH, SHELL_XML));
    const shell = shellObj.getInterface<ShellProxy>(SHELL_IFACE);
    return {
      onOwnerChanged: (cb) =>
        daemon.on('NameOwnerChanged', (name: string, _old: string, owner: string) => {
          if (name === SHELL_NAME) cb(owner !== '');
        }),
      hasOwner: () => live(daemon.NameHasOwner(SHELL_NAME)),
      onActiveWindowChanged: (cb) => shell.on('ActiveWindowChanged', cb),
      getActiveWindow: () => live(shell.GetActiveWindow()),
      listWindows: () => live(shell.ListWindows()),
      call: (method, ...args) =>
        live((shell[method] as (...a: unknown[]) => Promise<boolean>)(...args)),
      onError: (cb) => errorCbs.push(cb),
      close: () => bus.disconnect(),
    };
  } catch (err) {
    bus.disconnect();
    throw err;
  }
}
