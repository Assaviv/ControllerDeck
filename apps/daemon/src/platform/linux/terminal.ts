import type { Launcher, Terminal } from '../platform.js';

export interface TerminalApp {
  kind: 'ptyxis' | 'gnome-terminal';
  /** Absolute path. */
  path: string;
}

/** Ptyxis (Fedora's default), else gnome-terminal, else undefined. */
export function resolveTerminal(which: (name: string) => string | undefined) {
  const ptyxis = which('ptyxis');
  if (ptyxis) return { kind: 'ptyxis', path: ptyxis } satisfies TerminalApp;
  const gt = which('gnome-terminal');
  if (gt) return { kind: 'gnome-terminal', path: gt } satisfies TerminalApp;
  return undefined;
}

/**
 * Args for a new terminal window in `cwd` (an absolute, validated folder), optionally
 * running `command` (absolute path + fixed args) instead of the shell.
 */
export function terminalArgs(term: TerminalApp, cwd: string, command: readonly string[] = []) {
  const base =
    term.kind === 'ptyxis' ? ['--new-window', '-d', cwd] : [`--working-directory=${cwd}`];
  return command.length ? [...base, '--', ...command] : base;
}

export function createTerminal(launcher: Launcher, term: TerminalApp): Terminal {
  return { open: (cwd, command) => launcher.start(term.path, terminalArgs(term, cwd, command)) };
}
