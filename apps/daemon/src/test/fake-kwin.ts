import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import dbus from 'dbus-next';

// A KWin for the tests, on a private bus: never the user's. It runs the daemon's real scripts
// against the windows below, and numbers and unloads scripts like KWin 6 does.

/** A `dbus-daemon` of our own. */
export async function privateBus(): Promise<{ address: string; process: ChildProcess }> {
  const child = spawn('dbus-daemon', ['--session', '--nofork', '--print-address=1'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const address = await new Promise<string>((resolve) =>
    child.stdout.once('data', (d: Buffer) => resolve(d.toString().trim())),
  );
  return { address, process: child };
}

type Slot = (...args: unknown[]) => void;
const signal = () => {
  const slots = new Set<Slot>();
  return {
    connect: (f: Slot) => void slots.add(f),
    disconnect: (f: Slot) => void slots.delete(f),
    emit: (...args: unknown[]) => [...slots].forEach((f) => f(...args)),
  };
};

export type FakeWindow = ReturnType<FakeKWin['open']>;

interface Loaded {
  id: number;
  name: string;
  file: string;
  running: boolean;
  /** Another one had this number first, so nothing can reach it. */
  hidden: boolean;
}

export class FakeKWin {
  scripts: Loaded[] = [];
  /** The source of every script that ran. */
  readonly ran: string[] = [];
  /** Method calls wait here while it hangs. */
  private held?: (() => void)[];
  private bus!: dbus.MessageBus;
  private count = 0;
  private locked = false;
  private active: unknown = null;
  private readonly windows: unknown[] = [];
  readonly desktops = [{}, {}, {}];
  readonly workspace: Record<string, unknown>;

  constructor(private readonly address: string) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const kwin = this;
    this.workspace = {
      desktops: this.desktops,
      currentDesktop: this.desktops[0],
      windowActivated: signal(),
      windowList: () => [...this.windows],
      get stackingOrder() {
        return [...kwin.windows];
      },
      get activeWindow() {
        return kwin.active;
      },
      set activeWindow(w) {
        kwin.focus(w);
      },
    };
  }

  async start(): Promise<void> {
    this.bus = dbus.sessionBus({ busAddress: this.address });
    this.bus.on('error', () => {});
    (this.bus as unknown as { addMethodHandler(f: (m: dbus.Message) => boolean): void })
      // After the message was handled, like the event loop in KWin.
      .addMethodHandler((m) => (this.held ? !!this.held.push(() => this.call(m)) : this.call(m)));
    await this.bus.requestName('org.kde.KWin', 0);
  }

  /** Its windows and scripts are gone, like after a crash. */
  stop(): void {
    this.bus.disconnect();
    this.scripts = [];
    this.windows.length = 0;
    this.active = null;
  }

  hang(): void {
    this.held = [];
  }

  wake(): void {
    const { held } = this;
    this.held = undefined;
    held?.forEach((f) => f());
  }

  lock(on: boolean): void {
    this.locked = on;
    const m = dbus.Message.newSignal(
      '/ScreenSaver',
      'org.freedesktop.ScreenSaver',
      'ActiveChanged',
    );
    this.bus.send(Object.assign(m, { signature: 'b', body: [on] }));
  }

  names = () => this.scripts.map((s) => s.name);

  open(props: { desktopFileName?: string; resourceClass?: string; captionNormal?: string } = {}) {
    const id = `00000000-0000-4000-8000-${String(++this.count).padStart(12, '0')}`;
    const w = {
      id,
      internalId: `{${id}}`,
      desktopFileName: 'org.x.App',
      resourceClass: 'org.x.App',
      captionNormal: 'A window',
      desktops: [this.desktops[0]],
      onAllDesktops: false,
      specialWindow: false,
      popupWindow: false,
      skipTaskbar: false,
      minimized: false,
      fullScreen: false,
      maximized: [false, false],
      setMaximize: (v: boolean, h: boolean) => void (w.maximized = [v, h]),
      closeWindow: () => {
        this.windows.splice(this.windows.indexOf(w), 1);
        if (this.active === w) this.focus(null);
      },
      captionNormalChanged: signal(),
      desktopFileNameChanged: signal(),
      windowClassChanged: signal(),
      desktopsChanged: signal(),
      setTitle: (title: string) => {
        w.captionNormal = title;
        w.captionNormalChanged.emit();
      },
      ...props,
    };
    this.windows.push(w);
    this.focus(w);
    return w;
  }

  focus(w: unknown): void {
    this.active = w;
    if (w) this.windows.push(...this.windows.splice(this.windows.indexOf(w), 1));
    (this.workspace.windowActivated as ReturnType<typeof signal>).emit(w);
  }

  /** A script of the user, which is running. */
  addScript(name: string): void {
    this.load('', name);
    this.scripts.at(-1)!.running = true;
  }

  unload(name: string): boolean {
    const at = this.scripts.findIndex((s) => s.name === name);
    if (at >= 0) this.scripts.splice(at, 1);
    return at >= 0;
  }

  private load(file: string, name: string): number {
    if (this.scripts.some((s) => s.name === name)) return -1;
    const id = this.scripts.length;
    const hidden = this.scripts.some((s) => s.id === id);
    this.scripts.push({ id, name, file, running: false, hidden });
    return id;
  }

  private run(script: Loaded): void {
    if (script.running) return;
    script.running = true;
    const source = readFileSync(script.file, 'utf8');
    this.ran.push(source);
    const callDBus = (
      destination: string,
      path: string,
      iface: string,
      member: string,
      ...body: string[]
    ) => {
      const signature = 's'.repeat(body.length);
      const m = { destination, path, interface: iface, member, signature, body };
      this.bus.call(new dbus.Message(m)).catch(() => {});
    };
    class QTimer {
      active = false;
      interval = 0;
      timeout = signal();
      start() {
        this.active = true;
        setTimeout(() => {
          this.active = false;
          this.timeout.emit();
        }, this.interval);
      }
    }
    runInNewContext(source, { workspace: this.workspace, callDBus, QTimer });
  }

  private call(m: dbus.Message): boolean {
    const [a, b] = m.body as [string, string];
    const answer = (signature: string, body: unknown[]) => {
      this.bus.send(dbus.Message.newMethodReturn(m, signature, body));
      return true;
    };
    if (m.path === '/Scripting' && m.interface === 'org.kde.kwin.Scripting') {
      if (m.member === 'loadScript') return answer('i', [this.load(a, b)]);
      if (m.member === 'unloadScript') return answer('b', [this.unload(a)]);
    }
    if (m.path === '/ScreenSaver' && m.member === 'GetActive') return answer('b', [this.locked]);
    const id = /^\/Scripting\/Script(\d+)$/.exec(m.path ?? '')?.[1];
    const script = this.scripts.find((s) => s.id === Number(id) && !s.hidden);
    if (script && m.interface === 'org.kde.kwin.Script' && m.member === 'run') {
      this.run(script);
      return answer('', []);
    }
    return false;
  }
}
