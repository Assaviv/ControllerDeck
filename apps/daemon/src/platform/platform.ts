import type { EventEmitter } from 'node:events';
import type {
  CodePlace,
  LockerName,
  MouseButton,
  PlatformInfo,
  TerminalName,
  WindowInfo,
} from '@controllerdeck/protocol';
import type { PipeProcess } from '../exec.js';
import { ConnectorError } from '../connectors/define.js';
import type { StatusProvider } from '../status/hub.js';

// Everything the daemon needs from the operating system or the desktop (07/01). Each target is
// one implementation of `Platform`; nothing outside this folder starts a system tool or talks to
// a desktop service itself.

/**
 * A part is there, or says why not. `reason` is shown on the phone: a short sentence, without
 * paths, commands or their output.
 */
export type Part<T> = { ok: true; api: T } | { ok: false; reason: string };

/** The part's functions, or an error with the reason for the phone. */
export function need<T>(part: Part<T>): T {
  if (!part.ok) throw new ConnectorError(part.reason);
  return part.api;
}

export interface AppInfo {
  /** Opaque: only this PC's `apps` part knows what it means. */
  id: string;
  name: string;
  icon?: string;
  /** Opens web links. */
  browser: boolean;
}

export interface Apps {
  /** Installed apps for the pickers, by name. */
  list(): Promise<AppInfo[]>;
  /** Refuses an id that isn't in the installed list. */
  launch(id: string): Promise<void>;
  /** Opens a link in this browser; refuses anything but an installed browser. */
  openIn(id: string, url: string): Promise<void>;
  /** The friendly name of a window's app; null when unknown. */
  nameFor(w: Pick<WindowInfo, 'appId' | 'wmClass'>): string | null;
}

export interface Launcher {
  /** Opens a link, file or folder with its default app. */
  open(target: string): Promise<void>;
  /** Starts a program that outlives the daemon. `file` must be absolute. */
  start(file: string, args: readonly string[], opts?: { cwd?: string }): Promise<void>;
}

export interface Terminal {
  /** A new window in `cwd`, running `command` (absolute path and fixed arguments) if given. */
  open(cwd: string, command?: readonly string[]): Promise<void>;
  /** Those installed that `settings.terminal` can name, the default first. */
  readonly installed: readonly TerminalName[];
}

/** The longest text `keys.type` takes. */
export const MAX_TYPE_LENGTH = 2000;

export interface Keys {
  /** Presses a combination such as `Ctrl+Shift+T` in the focused window. */
  combo(combo: string): Promise<void>;
  /** Types into the focused window (US layout). The text is never logged. */
  type(text: string): Promise<void>;
}

export interface Pointer {
  /** Whole pixels, relative. */
  move(dx: number, dy: number): void;
  /** Whole wheel notches: `dy` positive = down, `dx` positive = right. */
  scroll(dx: number, dy: number): void;
  button(button: MouseButton, down: boolean): void;
  /** Wheel clicks for the scroll slider (positive = up / right), done when they are sent. */
  wheel(axis: 'vertical' | 'horizontal', clicks: number): Promise<void>;
}

export interface Audio {
  toggleMute(): Promise<void>;
  toggleMicMute(): Promise<void>;
  /** `up` never goes past 100%. */
  changeVolume(mode: 'up' | 'down' | 'set', percent: number): Promise<void>;
  /** For a slider, which calls it many times a second. */
  setVolume(percent: number): Promise<void>;
  /** State key `volume`. */
  readonly volume: StatusProvider;
}

export type MediaAction = 'play-pause' | 'next' | 'previous' | 'stop';

export interface Media {
  /** Names of the players that run now. */
  players(): Promise<string[]>;
  /** Without `player`: the active one. */
  control(action: MediaAction, player?: string): Promise<void>;
  /** 0..1 of the current track. For a slider, which calls it many times a second. */
  seek(fraction: number): Promise<void>;
  /** State keys `media.nowPlaying` and `media.position`. */
  readonly nowPlaying: StatusProvider;
  readonly position: StatusProvider;
}

export interface Brightness {
  change(mode: 'up' | 'down' | 'set', percent: number): Promise<void>;
  /** For a slider, which calls it many times a second. */
  setLevel(percent: number): Promise<void>;
  /** State key `system.brightness`. */
  readonly level: StatusProvider;
}

export interface Stats {
  /** State keys `sys.cpu` and `sys.mem`. */
  readonly cpu: StatusProvider;
  readonly memory: StatusProvider;
}

export type WindowActionName = 'maximize' | 'unmaximize' | 'minimize' | 'close' | 'fullscreen';

/**
 * Workspaces are 0-based. Window ids are opaque strings. Actions answer false when the window,
 * app or workspace isn't there.
 */
export interface Windows {
  activeWindow(): Promise<WindowInfo | null>;
  listWindows(): Promise<WindowInfo[]>;
  focusWindow(id: string): Promise<boolean>;
  /** Launches the app if it isn't running. */
  focusApp(appId: string): Promise<boolean>;
  cycleApp(appId: string): Promise<boolean>;
  moveToWorkspace(id: string, ws: number): Promise<boolean>;
  switchWorkspace(ws: number): Promise<boolean>;
  windowAction(id: string, action: WindowActionName): Promise<boolean>;
  /** Actions this desktop doesn't have, with the reason for the phone. Absent: it has them all. */
  readonly unsupported?: Readonly<Partial<Record<WindowActionName, string>>>;
}

export interface Clipboard {
  read(): Promise<string>;
  write(text: string): Promise<void>;
}

export type ScreenshotMode = 'interactive' | 'screen';

export interface Session {
  lock(): Promise<void>;
  /** Installed lockers `settings.locker` can name, the default first. Absent: the desktop locks. */
  readonly lockers?: readonly LockerName[];
  /** Why it can't lock now, for the phone. */
  readonly noLock?: string;
  notify(title: string, body: string): Promise<void>;
  /**
   * A one-time code: a notification that stays until it is read. When nothing can show one, in the
   * terminal that the daemon runs in. Says which it was. Never logged.
   */
  showCode(title: string, body: string): Promise<CodePlace>;
  /**
   * `interactive` opens the desktop's own tool. Throws `cancelled` when that was closed without
   * a screenshot, or is already open.
   */
  screenshot(mode: ScreenshotMode): Promise<void>;
  /** Why it can't take one now, for the phone: at all, or in one of the ways. */
  readonly noScreenshot?: string | Partial<Record<ScreenshotMode, string>>;
}

export interface Bluetooth {
  /**
   * Starts the helper that owns the phone's connection. It copies bytes in frames, both ways:
   * bluetooth/service.ts writes and reads them, linux/bluetooth.ts describes them. It ends when
   * its stdin closes. An exit with code `ENOENT` means that something isn't installed.
   */
  start(onOutput: (chunk: Buffer) => void): PipeProcess;
}

export interface Parts {
  apps: Apps;
  launcher: Launcher;
  terminal: Terminal;
  keys: Keys;
  pointer: Pointer;
  windows: Windows;
  audio: Audio;
  media: Media;
  brightness: Brightness;
  stats: Stats;
  clipboard: Clipboard;
  session: Session;
  bluetooth: Bluetooth;
}

export type PartName = keyof Parts;

export const PART_NAMES = Object.keys({
  apps: 0,
  launcher: 0,
  terminal: 0,
  keys: 0,
  pointer: 0,
  windows: 0,
  audio: 0,
  media: 0,
  brightness: 0,
  stats: 0,
  clipboard: 0,
  session: 0,
  bluetooth: 0,
} satisfies Record<PartName, 0>) as PartName[];

/** For the status panel. */
export function platformInfo(platform: Platform): PlatformInfo {
  const missing = PART_NAMES.flatMap((part) => {
    const p = platform[part];
    return p.ok ? [] : [{ part, reason: p.reason }];
  });
  const lockers = platform.session.ok ? platform.session.api.lockers : undefined;
  return {
    id: platform.id,
    desktop: platform.desktop,
    missing,
    terminals: platform.terminal.ok ? [...platform.terminal.api.installed] : undefined,
    lockers: lockers && [...lockers],
    usbRules: platform.usbRules,
  };
}

/**
 * The parts are getters: a part can come and go while the daemon runs, so read it when you use
 * it and never keep it.
 */
export type Platform = { readonly [K in PartName]: Part<Parts[K]> } & {
  /** `linux`, … */
  readonly id: string;
  /** `gnome`, `kde`, `sway`, `hyprland`, or the name of a desktop we have nothing special for. */
  readonly desktop?: string;
  /** The package with the rules that let this user open a phone over USB, if we know it. */
  readonly usbRules?: string;
  /** Unlike the parts, always there. */
  readonly paths: Paths;
  readonly events: EventEmitter<PlatformEvents>;
  /** Starts following the active window. Before it, the platform only answers. */
  start(): Promise<void>;
  /** Ends what the parts have running (helpers, bus connections). */
  close(): void | Promise<void>;
};

export interface PlatformEvents {
  /** A part appeared or disappeared. Not every part can tell; the others show when read. */
  parts: [];
  /** The focused window changed. `available` is false when the desktop can't say. */
  window: [available: boolean, window: WindowInfo | null];
  /** Pointer events were dropped; the reason is for the phone. */
  pointerLost: [reason: string];
}

export interface Paths {
  /** Where the config, the paired devices and the scripts are. */
  configDir(): string;
  /** Creates a folder that only this user can read, or makes it so. */
  makePrivateDir(dir: string): Promise<void>;
  /** Absolute path of a command-line program the user installed (`claude`, `code`). */
  findProgram(name: string): string | undefined;
}
