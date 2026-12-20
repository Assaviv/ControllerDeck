import { ConnectorError } from '../define.js';
import { findOnPath } from '../util/which.js';

export interface Terminal {
  kind: 'ptyxis' | 'gnome-terminal';
  /** Absolute path. */
  path: string;
}

/** Ptyxis (Fedora's default), else gnome-terminal, else undefined. */
export function resolveTerminal(which: (name: string) => string | undefined = findOnPath) {
  const ptyxis = which('ptyxis');
  if (ptyxis) return { kind: 'ptyxis', path: ptyxis } satisfies Terminal;
  const gt = which('gnome-terminal');
  if (gt) return { kind: 'gnome-terminal', path: gt } satisfies Terminal;
  return undefined;
}

/** Resolved once, when the connectors load at daemon startup. */
export const startupTerminal: Terminal | undefined = resolveTerminal();

export function requireTerminal(term: Terminal | undefined = startupTerminal): Terminal {
  if (!term) throw new ConnectorError('No terminal found (install ptyxis or gnome-terminal)');
  return term;
}

/**
 * Args for a new terminal window in `cwd` (an absolute, validated folder), optionally
 * running `command` (absolute path + fixed args) instead of the shell.
 */
export function terminalArgs(term: Terminal, cwd: string, command: readonly string[] = []) {
  const base =
    term.kind === 'ptyxis' ? ['--new-window', '-d', cwd] : [`--working-directory=${cwd}`];
  return command.length ? [...base, '--', ...command] : base;
}
