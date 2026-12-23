import { TERMINALS, type TerminalName } from '@controllerdeck/protocol';
import { describe, expect, it, vi } from 'vitest';
import { createTerminal, terminalArgs } from './terminal.js';

const CWD = '/home/u/my project; rm -rf $HOME';
const CMD = ['/home/u/.local/bin/claude', '--continue'];

/** Every one was run with these in a container (07/02), and the folder and command checked. */
const FOLDER: Record<TerminalName, string[]> = {
  ptyxis: ['--new-window', '-d', CWD],
  'gnome-terminal': [`--working-directory=${CWD}`],
  kgx: [`--working-directory=${CWD}`],
  konsole: ['--workdir', CWD],
  alacritty: ['--working-directory', CWD],
  kitty: ['--directory', CWD],
  foot: [`--working-directory=${CWD}`],
  ghostty: [`--working-directory=${CWD}`],
  xterm: [],
};
const USES_E: TerminalName[] = ['konsole', 'alacritty', 'ghostty', 'xterm'];

const launcher = () => ({ open: vi.fn(), start: vi.fn(async () => {}) });
const only =
  (...names: string[]) =>
  (name: string) =>
    names.includes(name) ? `/usr/bin/${name}` : undefined;

describe('terminals', () => {
  it.each(TERMINALS)('%s: folder and command are arguments of their own', (name) => {
    expect(terminalArgs(name, CWD)).toEqual(FOLDER[name]);
    expect(terminalArgs(name, CWD, CMD)).toEqual([
      ...FOLDER[name],
      USES_E.includes(name) ? '-e' : '--',
      ...CMD,
    ]);
  });

  it('xterm is started in the folder, the others are told', async () => {
    const l = launcher();
    await createTerminal(l, only('xterm'))!.open(CWD);
    expect(l.start.mock.calls).toEqual([['/usr/bin/xterm', [], { cwd: CWD }]]);
    await createTerminal(l, only('kgx'))!.open(CWD);
    expect(l.start.mock.lastCall).toEqual(['/usr/bin/kgx', FOLDER.kgx, undefined]);
  });

  it('takes the preferred one, or the first when that is gone', async () => {
    const opened = async (which: ReturnType<typeof only>, preferred?: TerminalName) => {
      const l = launcher();
      await createTerminal(l, which, preferred)!.open('/x');
      return (l.start.mock.lastCall as unknown as [string])[0];
    };
    expect(await opened(only('foot', 'kgx', 'ptyxis'))).toBe('/usr/bin/ptyxis');
    expect(await opened(only('foot', 'kgx', 'ptyxis'), 'foot')).toBe('/usr/bin/foot');
    expect(await opened(only('foot', 'kgx'), 'xterm')).toBe('/usr/bin/kgx');
    expect(createTerminal(launcher(), only(), 'foot')).toBeUndefined();
    expect(createTerminal(launcher(), only('foot', 'ptyxis'))!.installed).toEqual([
      'ptyxis',
      'foot',
    ]);
  });
});
