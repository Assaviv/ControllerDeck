import { readdir, stat } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import { WindowInfo } from '@controllerdeck/protocol';
import { ConnectorError } from '../../connectors/define.js';
import type { Apps, Part, WindowActionName, Windows } from '../platform.js';
import { desktopIdFor } from './app-name.js';
import type { DesktopEntryIndex } from './desktop-entries.js';
import type { LinuxDeps, OnWindow } from './index.js';

// What Sway and Hyprland have in common (07/04): sockets of the desktop in $XDG_RUNTIME_DIR, one
// that reports changes, and commands that are text. How they talk is in sway/ and hyprland/.

/** A window as the desktop describes it. Text from outside. */
export interface RawWindow {
  /** A decimal number. */
  id: string;
  /** What the window calls its app: the Wayland app id, or the X11 class. */
  app: unknown;
  title: unknown;
  /** 0-based; -1 for a workspace without a number of ours. */
  workspace: number;
}

export interface Compositor {
  /** `Sway`, `Hyprland`: for the phone. */
  readonly name: string;
  /** Sockets of this user that may belong to a running desktop, the best one first. */
  sockets(): Promise<string[]>;
  /**
   * Reports changes that may concern the focused window until the returned function is called.
   * `onEnd` is called once when the connection is lost. Rejects when nobody listens there.
   */
  follow(socket: string, onChange: () => void, onEnd: () => void): Promise<() => void>;
  /** The focused window. */
  active(socket: string): Promise<RawWindow | null>;
  /** All windows, the most recently used first. */
  list(socket: string): Promise<RawWindow[]>;
  // These answer false when the window isn't there. The ids and numbers have been checked.
  focus(socket: string, id: string): Promise<boolean>;
  close(socket: string, id: string): Promise<boolean>;
  toggleFullscreen(socket: string, id: string): Promise<boolean>;
  /** `workspace` is the desktop's own number, from 1. */
  move(socket: string, id: string, workspace: number): Promise<boolean>;
  show(socket: string, workspace: number): Promise<boolean>;
  /** Is the screen locked? Not every desktop can tell. */
  locked?(socket: string): Promise<boolean>;
}

/** The most that is read of one answer or message. Sway itself stops at 4 MB. */
export const MAX_MESSAGE = 8 * 1024 * 1024;
const ANSWER_MS = 3000;
/** Titles can change many times a second. The phones get at most ten changes. */
const SETTLE_MS = 100;
const RETRY_MS = 2000;

/** Our number for a workspace of the desktop, whose numbers start at 1. */
export const workspaceIndex = (n: unknown): number =>
  Number.isInteger(n) && (n as number) >= 1 ? (n as number) - 1 : -1;

/** The sockets among `paths` that belong to this user, the newest first. */
export async function ownSockets(paths: readonly string[]): Promise<string[]> {
  const found = await Promise.all(
    paths.map(async (path) => {
      const s = await stat(path).catch(() => undefined);
      return s?.isSocket() && s.uid === process.getuid?.() ? [{ path, at: s.mtimeMs }] : [];
    }),
  );
  return found
    .flat()
    .sort((a, b) => b.at - a.at)
    .map((s) => s.path);
}

/** Full paths of what is in `dir`; none when it isn't there. */
export const pathsIn = async (dir: string): Promise<string[]> =>
  (await readdir(dir).catch(() => [])).map((name) => join(dir, name));

/**
 * One question on a connection of its own. `read` gets everything received so far and returns the
 * answer once it is complete; `ended` is true when the other side has closed.
 */
export function ask<T>(
  socket: string,
  question: string | Buffer,
  read: (data: Buffer, ended: boolean) => T | undefined,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const s = connect(socket);
    const chunks: Buffer[] = [];
    let size = 0;
    const end = (err?: Error) => {
      clearTimeout(timer);
      s.destroy();
      if (err) reject(err);
    };
    const timer = setTimeout(() => end(new Error('no answer in time')), ANSWER_MS);
    const look = (ended: boolean) => {
      try {
        const answer = read(Buffer.concat(chunks), ended);
        if (answer !== undefined) {
          resolve(answer);
          end();
        } else if (ended) end(new Error('connection closed'));
      } catch (err) {
        end(err as Error);
      }
    };
    s.on('error', end);
    s.on('data', (chunk) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size > MAX_MESSAGE) end(new Error('answer too long'));
      else look(false);
    });
    s.on('end', () => look(true));
    s.write(question);
  });
}

/**
 * Opens a connection that stays, for `follow`. `onData` throws to end it. Resolves once connected;
 * `onEnd` is called once after that, unless we closed it.
 */
export function openStream(
  socket: string,
  onData: (chunk: Buffer) => void,
  onEnd: () => void,
): Promise<{ write(data: Buffer): void; close(): void }> {
  return new Promise((resolve, reject) => {
    const s = connect(socket);
    let closed = false;
    s.once('connect', () =>
      resolve({
        write: (data) => void s.write(data),
        close: () => {
          closed = true;
          s.destroy();
        },
      }),
    );
    s.on('error', reject); // Does nothing once it is connected; 'close' follows.
    s.on('data', (chunk) => {
      try {
        if (!closed) onData(chunk);
      } catch {
        s.destroy();
      }
    });
    s.on('close', () => {
      if (!closed) onEnd();
      closed = true;
    });
  });
}

/** Follows one desktop: finds it, reports its focused window, and finds it again after a restart. */
export class CompositorClient {
  /** The running desktop's socket; undefined while there is none. */
  socket: string | undefined;
  private unfollow?: () => void;
  private last?: string;
  private timer?: NodeJS.Timeout;
  private retry?: NodeJS.Timeout;
  private busy = false;
  private dirty = false;
  private stopped = false;
  /** Sockets without a desktop behind them, so that the log says so only once. */
  private readonly refused = new Set<string>();

  constructor(
    private readonly desktop: Compositor,
    private readonly toInfo: (raw: RawWindow) => WindowInfo | undefined,
    private readonly onWindow: OnWindow,
    private readonly log: LinuxDeps['log'],
  ) {}

  /** Never throws. Without the desktop it waits for it. */
  async start(): Promise<void> {
    for (const socket of await this.desktop.sockets()) {
      if (this.stopped) return;
      let ended = false;
      try {
        // A file of an earlier session has nobody behind it: then the next one is tried.
        const unfollow = await this.desktop.follow(
          socket,
          () => this.changed(),
          () => {
            ended = true;
            this.lost(socket);
          },
        );
        const active = await this.desktop.active(socket).catch((err: unknown) => {
          unfollow();
          throw err;
        });
        if (this.stopped) return unfollow();
        if (ended) continue;
        this.socket = socket;
        this.unfollow = unfollow;
        this.log.info({ socket }, `${this.desktop.name} available`);
        this.report(active);
        if (this.dirty) this.changed();
        return;
      } catch (err) {
        if (this.refused.has(socket)) continue;
        this.refused.add(socket);
        this.log.info({ socket, err: (err as Error).message }, `no ${this.desktop.name} here`);
      }
    }
    // Its start sends us nothing, so it is looked for again.
    if (!this.stopped) this.retry = setTimeout(() => void this.start(), RETRY_MS).unref();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    this.unfollow?.();
    this.socket = undefined;
  }

  private lost(socket: string): void {
    if (this.socket !== socket) return;
    this.log.info(`${this.desktop.name} went away`);
    this.socket = this.unfollow = this.last = undefined;
    this.onWindow(false, null);
    if (!this.stopped) this.retry = setTimeout(() => void this.start(), RETRY_MS).unref();
  }

  private changed(): void {
    this.dirty = true;
    if (this.timer || this.busy || this.stopped) return;
    this.timer = setTimeout(() => void this.refresh(), SETTLE_MS);
  }

  private async refresh(): Promise<void> {
    const { socket } = this;
    this.timer = undefined;
    if (!socket) return;
    this.busy = true;
    this.dirty = false;
    try {
      const active = await this.desktop.active(socket);
      if (this.socket === socket) this.report(active);
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, `${this.desktop.name} does not answer`);
      if (this.socket === socket) {
        this.unfollow?.();
        this.lost(socket);
      }
    } finally {
      this.busy = false;
      if (this.dirty) this.changed();
    }
  }

  private report(active: RawWindow | null): void {
    const window = (active && this.toInfo(active)) || null;
    const text = JSON.stringify(window);
    if (text === this.last) return;
    this.last = text;
    this.onWindow(true, window);
  }
}

type Index = Pick<DesktopEntryIndex, 'get' | 'has' | 'list'>;

/** With the app's desktop id, so that a rule or a button made from the app list means the same. */
export function toWindowInfo(raw: RawWindow, index: Index): WindowInfo | undefined {
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  const app = text(raw.app, 256) || null;
  const names = { wmClass: app, appId: app };
  const w = WindowInfo.safeParse({
    id: raw.id,
    ...names,
    appId: desktopIdFor(names, index) ?? app,
    title: text(raw.title, 1024),
    workspace: raw.workspace,
  });
  return w.success ? w.data : undefined;
}

/** `Firefox` and `firefox.desktop` are the same app. */
const appKey = (id: string) => id.toLowerCase().replace(/\.desktop$/, '');

/** Ids and workspaces can come from a phone or an old layout: only plain numbers get further. */
const isId = (id: string) => /^\d{1,20}$/.test(id);
const isWorkspace = (ws: number) => Number.isInteger(ws) && ws >= 0 && ws < 100;

export interface CompositorWindowsDeps {
  desktop: Compositor;
  client: Pick<CompositorClient, 'socket'>;
  index: () => Index;
  /** Starts an installed app. */
  launch: Apps['launch'];
  log: LinuxDeps['log'];
}

/** The `windows` part: there while the desktop's socket is. */
export function createCompositorWindows(deps: CompositorWindowsDeps): () => Part<Windows> {
  const { desktop, client, index, launch, log } = deps;
  const gone = `${desktop.name} is not running`;
  // They have no such state: "maximized" would be a window that fills its workspace anyway.
  const no = `Not available on ${desktop.name}`;
  const unsupported = { maximize: no, unmaximize: no, minimize: no };

  const on = async <T>(call: (socket: string) => Promise<T>): Promise<T> => {
    if (!client.socket) throw new ConnectorError(gone);
    try {
      return await call(client.socket);
    } catch (err) {
      log.warn({ err: (err as Error).message }, `${desktop.name} command failed`);
      throw new ConnectorError(client.socket ? `${desktop.name} could not do that` : gone);
    }
  };
  const list = async () => {
    const apps = index();
    return (await on((s) => desktop.list(s))).flatMap((w) => toWindowInfo(w, apps) ?? []);
  };
  const activeWindow = async () => {
    const raw = await on((s) => desktop.active(s));
    return (raw && toWindowInfo(raw, index())) ?? null;
  };
  const focusWindow = async (id: string) => isId(id) && on((s) => desktop.focus(s, id));

  /** To the app's window that `pick` chooses, or starts the app when it has none. */
  const toApp = async (appId: string, pick: (own: WindowInfo[]) => Promise<WindowInfo>) => {
    const own = (await list()).filter((w) => appKey(w.appId ?? '') === appKey(appId));
    if (own.length > 0) return focusWindow((await pick(own)).id);
    const id = appId.endsWith('.desktop') ? appId : `${appId}.desktop`;
    if (!index().has(id)) return false;
    await launch(id);
    return true;
  };

  const api: Windows = {
    unsupported,
    activeWindow,
    listWindows: list,
    focusWindow,
    focusApp: (appId) => toApp(appId, async (own) => own[0]!),
    // By id, which never changes, so that pressing again visits every window.
    cycleApp: (appId) =>
      toApp(appId, async (own) => {
        const active = await activeWindow();
        const sorted = [...own].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
        const at = sorted.findIndex((w) => w.id === active?.id);
        return at < 0 ? own[0]! : sorted[(at + 1) % sorted.length]!;
      }),
    moveToWorkspace: async (id, ws) =>
      isId(id) && isWorkspace(ws) && on((s) => desktop.move(s, id, ws + 1)),
    switchWorkspace: async (ws) => isWorkspace(ws) && on((s) => desktop.show(s, ws + 1)),
    windowAction: async (id, action: WindowActionName) => {
      if (action !== 'close' && action !== 'fullscreen') throw new ConnectorError(no);
      if (!isId(id)) return false;
      return on((s) =>
        action === 'close' ? desktop.close(s, id) : desktop.toggleFullscreen(s, id),
      );
    },
  };
  return () => (client.socket ? { ok: true, api } : { ok: false, reason: gone });
}
