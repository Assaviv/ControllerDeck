import { TERMINALS, type TerminalName } from '@controllerdeck/protocol';
import type { Launcher, Terminal } from '../platform.js';

type Args = (cwd: string, command: readonly string[]) => string[];

const after =
  (separator: string, folder: (cwd: string) => string[]): Args =>
  (cwd, command) =>
    command.length ? [...folder(cwd), separator, ...command] : folder(cwd);

/**
 * Args for a new window in `cwd` (an absolute, validated folder), optionally running `command`
 * (absolute path + fixed args) instead of the shell. Always separate arguments, so none of them
 * is ever read by a shell.
 */
const ARGS: Record<TerminalName, Args> = {
  ptyxis: after('--', (cwd) => ['--new-window', '-d', cwd]),
  'gnome-terminal': after('--', (cwd) => [`--working-directory=${cwd}`]),
  kgx: after('--', (cwd) => [`--working-directory=${cwd}`]),
  konsole: after('-e', (cwd) => ['--workdir', cwd]),
  alacritty: after('-e', (cwd) => ['--working-directory', cwd]),
  kitty: after('--', (cwd) => ['--directory', cwd]),
  foot: after('--', (cwd) => [`--working-directory=${cwd}`]),
  ghostty: after('-e', (cwd) => [`--working-directory=${cwd}`]),
  // Has no argument for the folder: it is started in it.
  xterm: after('-e', () => []),
};

export const terminalArgs = (
  name: TerminalName,
  cwd: string,
  command: readonly string[] = [],
): string[] => ARGS[name](cwd, command);

/**
 * The preferred terminal, else the desktop's own (`own`), else the first one installed, else
 * undefined.
 */
export function createTerminal(
  launcher: Launcher,
  which: (name: string) => string | undefined,
  preferred?: TerminalName,
  own?: TerminalName,
): Terminal | undefined {
  const names = own ? [own, ...TERMINALS.filter((name) => name !== own)] : TERMINALS;
  const found = names.flatMap((name) => {
    const path = which(name);
    return path ? [{ name, path }] : [];
  });
  // A preferred one that was uninstalled since: any other is better than none.
  const term = found.find((t) => t.name === preferred) ?? found[0];
  if (!term) return undefined;
  return {
    installed: found.map((t) => t.name),
    open: (cwd, command) =>
      launcher.start(
        term.path,
        terminalArgs(term.name, cwd, command),
        term.name === 'xterm' ? { cwd } : undefined,
      ),
  };
}
