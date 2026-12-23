import { EventEmitter } from 'node:events';
import type { FastifyBaseLogger } from 'fastify';
import {
  follow as defaultFollow,
  launch as defaultLaunch,
  logged,
  pipe as defaultPipe,
  run as defaultRun,
  type Exec,
  type Follower,
  type Launch,
  type Piper,
  type Runner,
} from '../../exec.js';
import type { LockerName, TerminalName, WindowInfo } from '@controllerdeck/protocol';
import type {
  Part,
  Platform,
  PlatformEvents,
  Pointer,
  Session,
  Terminal,
  Windows,
} from '../platform.js';
import { createApps } from './apps.js';
import { createAudio } from './audio.js';
import { createBluetooth } from './bluetooth.js';
import { createBrightness } from './brightness.js';
import { createClipboard } from './clipboard.js';
import { ShellClient, type ShellApi } from './gnome/shell.js';
import { createWindows } from './gnome/windows.js';
import { createHyprlandIpc } from './hyprland/hyprland.js';
import { createKde } from './kde/index.js';
import { createLauncher } from './launcher.js';
import { createMedia } from './media.js';
import { configDir, makePrivateDir } from './paths.js';
import { createPointer } from './pointer.js';
import { createSession } from './session.js';
import { cpuProvider, memProvider } from './stats.js';
import { createSwayIpc } from './sway/sway.js';
import { createTerminal } from './terminal.js';
import { createTiling, firstToAnswer } from './tiling.js';
import { thisUsbRulesPackage } from './usb-rules.js';
import { findOnPath, userBinDirs } from './which.js';
import { YdotooldSink } from './ydotoold.js';
import { keysPart, ydotoolProblem } from './ydotool.js';

export interface LinuxOptions {
  log: Pick<FastifyBaseLogger, 'info' | 'warn'>;
  /** For the connection to the desktop; defaults to `log`. */
  shellLog?: LinuxOptions['log'];
  desktop?: string;
  /** `settings.terminal`, read on every use. */
  preferredTerminal?: () => TerminalName | undefined;
  /** `settings.locker`, read on every use. */
  preferredLocker?: () => LockerName | undefined;
  // The rest is for tests, so that nothing touches the real desktop.
  run?: Runner;
  follow?: Follower;
  pipe?: Piper;
  launch?: Launch;
  /** In place of the GNOME extension's client. */
  shell?: ShellApi;
  /** Finds a program on `PATH`, then in `extraDirs`. */
  find?: (name: string, extraDirs?: readonly string[]) => string | undefined;
  /** In place of the daemon's own terminal. */
  tty?: string;
}

/** What the parts are built from. */
export interface LinuxDeps {
  /** Starts a tool and logs it. */
  exec: Exec;
  /** The same without a log line: for codes, and for what runs many times a second. */
  run: Runner;
  follow: Follower;
  /** Starts a program that stays in the foreground, without waiting for its end. */
  launch: Launch;
  log: LinuxOptions['log'];
  /** As in `LinuxOptions`. */
  desktop?: string;
  tty?: string;
}

/** Gets every change: the windows are there or not, and the focused one. */
export type OnWindow = (available: boolean, window: WindowInfo | null) => void;

/** What one desktop adds to the parts that are the same on all of them. */
export interface Desktop {
  windows(): Part<Windows>;
  /** What it does in another way than `session.ts`. */
  readonly session?: Partial<Session>;
  start(): Promise<void>;
  close(): void | Promise<void>;
}

const NO_DESKTOP: Desktop = {
  windows: () => ({ ok: false, reason: 'Window actions are not available on this desktop' }),
  start: async () => {},
  close: () => {},
};

export function createLinuxPlatform(opts: LinuxOptions): Platform {
  const { log } = opts;
  const run = opts.run ?? defaultRun;
  const find = opts.find ?? ((name, dirs) => findOnPath(name, process.env.PATH, dirs));
  const deps: LinuxDeps = {
    exec: logged(run, log),
    run,
    follow: opts.follow ?? defaultFollow,
    launch: opts.launch ?? defaultLaunch,
    log,
    desktop: opts.desktop,
    tty: opts.tty,
  };

  /** There while `tool` is on `PATH`, which is looked up on every use. */
  const withTool = <T>(tool: string, api: T): Part<T> =>
    find(tool) ? { ok: true, api } : { ok: false, reason: `${tool} is not installed` };

  const apps = createApps(deps);
  const launcher = createLauncher(deps);
  const events = new EventEmitter<PlatformEvents>();
  const pipe = opts.pipe ?? defaultPipe;
  const sink = new YdotooldSink({
    log,
    pipe,
    onError: (reason) => events.emit('pointerLost', reason),
  });
  const pointer = createPointer(sink, run);
  let onBus = false;
  const onWindow: OnWindow = (available, window) => {
    events.emit('window', available, window);
    if (available === onBus) return;
    onBus = available;
    events.emit('parts');
  };
  const shellLog = opts.shellLog ?? log;
  const gnome = (report: OnWindow): Desktop => {
    const client = new ShellClient({ store: { update: report }, log: shellLog });
    return {
      windows: createWindows(opts.shell ?? client, log),
      start: () => client.start(),
      close: () => client.stop(),
    };
  };
  const tiling = { find: (name: string) => find(name), preferredLocker: opts.preferredLocker };
  const sway = (report: OnWindow) =>
    createTiling(createSwayIpc(), deps, shellLog, report, apps, tiling);
  const hyprland = (report: OnWindow) =>
    createTiling(createHyprlandIpc(), deps, shellLog, report, apps, tiling);
  const desktop = ((): Desktop => {
    if (opts.desktop === 'kde') return createKde(deps, shellLog, onWindow, apps);
    if (opts.desktop === 'sway') return sway(onWindow);
    if (opts.desktop === 'hyprland') return hyprland(onWindow);
    // No desktop name at all (a bare systemd session) may still be GNOME: the client just waits.
    if (opts.desktop === undefined) return firstToAnswer(onWindow, [gnome, sway, hyprland]);
    if (opts.desktop !== 'gnome') return NO_DESKTOP;
    return gnome(onWindow);
  })();
  const session = createSession(deps);
  const audio = createAudio(deps);
  const media = createMedia(deps);
  const brightness = createBrightness(deps);
  const clipboard = createClipboard(deps);

  return {
    id: 'linux',
    desktop: opts.desktop,
    get usbRules() {
      return thisUsbRulesPackage();
    },
    paths: {
      configDir: () => configDir(),
      makePrivateDir,
      findProgram: (name) => find(name, userBinDirs()),
    },
    get apps() {
      return withTool('gtk-launch', apps);
    },
    launcher: { ok: true, api: launcher },
    get terminal(): Part<Terminal> {
      const own = opts.desktop === 'kde' ? 'konsole' : undefined;
      const which = (name: string) => find(name);
      const api = createTerminal(launcher, which, opts.preferredTerminal?.(), own);
      const install = own ?? 'ptyxis or gnome-terminal';
      return api
        ? { ok: true, api }
        : { ok: false, reason: `No terminal found (install ${install})` };
    },
    get keys() {
      return keysPart(deps, find('ydotool'));
    },
    get pointer(): Part<Pointer> {
      const problem = ydotoolProblem(find('ydotool'));
      return problem ? { ok: false, reason: problem } : { ok: true, api: pointer };
    },
    get windows() {
      return desktop.windows();
    },
    get audio() {
      return withTool('wpctl', audio);
    },
    get media() {
      return withTool('playerctl', media);
    },
    get brightness() {
      return withTool('brightnessctl', brightness);
    },
    stats: { ok: true, api: { cpu: cpuProvider(), memory: memProvider() } },
    get clipboard() {
      return find('wl-copy') ? withTool('wl-paste', clipboard) : withTool('wl-copy', clipboard);
    },
    get session(): Part<Session> {
      // Its getters look at what is installed, so they are read again every time.
      return { ok: true, api: desktop.session ? { ...session, ...desktop.session } : session };
    },
    events,
    start: async () => {
      await launcher.prepare();
      await desktop.start();
    },
    close: () => {
      sink.close();
      return desktop.close();
    },
    bluetooth: { ok: true, api: createBluetooth(pipe) },
  };
}
