import { describe, expect, it, vi } from 'vitest';
import { createLauncher } from './launcher.js';

const log = { info: vi.fn(), warn: vi.fn() };

/** A launcher on a PC whose systemd-run answers `version`. */
function setup(version: string | Error) {
  const run = vi.fn(async () => {
    if (version instanceof Error) throw version;
    return { stdout: version, exitCode: 0 };
  });
  const exec = vi.fn(async () => ({ stdout: '', exitCode: 0 }));
  const launch = vi.fn(async () => {});
  const l = createLauncher({ run, exec, launch, log, follow: vi.fn() as never });
  return { l, run, exec, launch };
}

const SERVICE = ['--user', '--collect', '--quiet', '--property=ExitType=cgroup'];
const SCOPE = ['--user', '--scope', '--collect', '--quiet'];

describe('starting programs outside the daemon', () => {
  it.each([
    'systemd 259 (259.10-1.fc44)\n+PAM',
    'systemd 250 (250.3-1)',
    'something else',
    new Error('no'),
  ])('as a service with ExitType=cgroup: %s', async (version) => {
    const s = setup(version);
    await s.l.start('/usr/bin/code', ['--', '/x']);
    await s.l.start('/usr/bin/xterm', [], { cwd: '/a b' });
    expect(s.exec.mock.calls).toEqual([
      ['systemd-run', [...SERVICE, '--', '/usr/bin/code', '--', '/x'], undefined],
      ['systemd-run', [...SERVICE, '--working-directory=/a b', '--', '/usr/bin/xterm'], undefined],
    ]);
    expect(s.launch).not.toHaveBeenCalled();
  });

  it('as a scope before systemd 250, without waiting for its end', async () => {
    const s = setup('systemd 249 (249.11-0ubuntu3.16)\n+PAM');
    await s.l.start('/usr/bin/xterm', ['-e', 'x'], { cwd: '/a b' });
    expect(s.launch.mock.calls).toEqual([
      ['systemd-run', [...SCOPE, '--', '/usr/bin/xterm', '-e', 'x'], { cwd: '/a b' }],
    ]);
    expect(s.exec).not.toHaveBeenCalled();
    // A failure reaches the caller.
    s.launch.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'ENOENT' }));
    await expect(s.l.start('/x', [])).rejects.toThrow('systemd-run is not installed');
    s.launch.mockRejectedValueOnce(new Error('exit code 1'));
    await expect(s.l.start('/x', [])).rejects.toThrow('exit code 1');
  });

  it('reads the version once', async () => {
    const s = setup('systemd 259');
    expect(s.run).not.toHaveBeenCalled();
    await s.l.prepare();
    await s.l.start('/x', []);
    await s.l.start('/x', []);
    expect(s.run.mock.calls).toEqual([['systemd-run', ['--version']]]);
  });

  it('lets systemd put no variables in the arguments', async () => {
    const odd = ['${HOME}', '$(x) $1'];
    const now = setup('systemd 259');
    await now.l.start('/x', odd);
    expect(now.exec.mock.calls).toEqual([
      ['systemd-run', [...SERVICE, '--', '/x', '$${HOME}', '$$(x) $$1'], undefined],
    ]);
    const old = setup('systemd 249'); // a scope takes them as they are
    await old.l.start('/x', odd);
    expect(old.launch).toHaveBeenCalledWith('systemd-run', [...SCOPE, '--', '/x', ...odd], {
      cwd: undefined,
    });
  });
});
