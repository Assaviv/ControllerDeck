import type { WindowInfo } from '@controllerdeck/protocol';
import { ConnectorError } from '../connectors/define.js';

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
  start(file: string, args: readonly string[]): Promise<void>;
}

export interface Terminal {
  /** A new window in `cwd`, running `command` (absolute path and fixed arguments) if given. */
  open(cwd: string, command?: readonly string[]): Promise<void>;
}

export interface Parts {
  apps: Apps;
  launcher: Launcher;
  terminal: Terminal;
}

export type PartName = keyof Parts;

/**
 * The parts are getters: a part can come and go while the daemon runs, so read it when you use
 * it and never keep it.
 */
export type Platform = { readonly [K in PartName]: Part<Parts[K]> } & {
  /** `linux`, … */
  readonly id: string;
  /** `gnome`, or the name of a desktop we have nothing special for. */
  readonly desktop?: string;
  /** Unlike the parts, always there. */
  readonly paths: Paths;
};

export interface Paths {
  /** Absolute path of a command-line program the user installed (`claude`, `code`). */
  findProgram(name: string): string | undefined;
}
