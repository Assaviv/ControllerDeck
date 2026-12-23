import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// scripts/install.sh (07/02), run for real in a folder that stands in for the whole PC: its own
// HOME, /etc and PATH. `sudo`, `systemctl` and the package managers are stand-ins that note how
// they were called. The real package managers were run in containers.

const INSTALL = fileURLToPath(new URL('../../../../scripts/install.sh', import.meta.url));

/** What the script itself uses. Nothing else of this PC is on its PATH. */
const BASE = ['bash', 'dirname', 'id', 'sed', 'grep', 'head', 'tail', 'cat', 'awk', 'mkdir', 'tee'];
const ALSO = ['readlink', 'ln', 'jq', 'date', 'cp', 'mktemp', 'chmod', 'mv'];

/** Commands an ordinary GNOME desktop with everything has. */
const ALL = [
  ...['ydotool', 'ydotoold', 'adb', 'gtk-launch', 'gio', 'wpctl', 'playerctl', 'brightnessctl'],
  ...['wl-copy', 'notify-send', 'curl', 'getfacl'],
];

interface Pc {
  manager?: 'dnf' | 'apt-get' | 'pacman';
  /** Installed commands. */
  has?: string[];
  /** The version of ydotool the package manager offers; `''` = none. */
  offers?: string;
  /** apt has downloaded its lists. */
  lists?: boolean;
}

async function pc({ manager, has = ALL, offers = '1.0.4-3', lists = true }: Pc) {
  const root = await mkdtemp(join(tmpdir(), 'cd-install-'));
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  const put = async (path: string, text: string, mode = 0o644) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
    await chmod(path, mode);
  };
  const tool = (name: string, body: string) =>
    put(join(bin, name), `#!/bin/bash\n${body}\n`, 0o755);
  await mkdir(bin);
  await mkdir(home);
  for (const name of [...BASE, ...ALSO]) await symlink(`/usr/bin/${name}`, join(bin, name));
  const LOG = `echo "\${0##*/} $*" >>'${root}/calls'`;
  for (const name of has) await tool(name, 'exit 0');
  if (has.includes('ydotool')) await put(join(bin, 'ydotool'), '\x7fELF YDOTOOL_SOCKET', 0o755);
  await tool('getfacl', 'echo "user:$(id -un):rw-"');
  await put(join(root, 'usr/bin/python3'), '#!/bin/bash\nexit 0\n', 0o755);
  await mkdir(join(root, 'etc/udev/rules.d'), { recursive: true });
  await mkdir(join(root, 'etc/modules-load.d'), { recursive: true });
  await tool('sudo', `${LOG}\n"$@"`);
  await tool('modprobe', 'exit 0');
  await tool('udevadm', 'exit 0');
  await tool('sleep', 'exit 0');
  // The user's services: a file per service that is on.
  await tool(
    'systemctl',
    `${LOG}
case "$*" in
  *"enable ydotoold.service") : >'${root}/on' ;;
  *is-enabled*ydotool.service) exit 1 ;;
  *is-enabled*ydotoold*) test -e '${root}/on' ;;
  "--user is-active ydotoold.service") echo active ;;
esac`,
  );
  if (manager) {
    // Installing puts the commands there. The names of the packages are checked in containers.
    const made = ALL.map((n) => `[[ -e '${bin}/${n}' ]] || cp '${bin}/udevadm' '${bin}/${n}'`);
    await tool(
      manager,
      `${LOG}\n[[ " $* " != *" install "* && $1 != -S ]] || { ${made.join('; ')}; }
[[ $1 != -Si ]] || echo "Version         : ${offers || '1'}"
[[ $2 != repoquery ]] || echo "${offers.split('-')[0]}"`,
    );
    if (manager === 'apt-get') {
      await tool(
        'apt-cache',
        `if [[ $2 == ydotool ]]; then echo "  Candidate: ${offers || '(none)'}"; else echo "  Candidate: 1:2.3"; fi`,
      );
      if (lists) await put(join(root, 'var/lib/apt/lists/x_Packages'), '');
    }
  }
  const run = (args: string[] = [], env: Record<string, string> = {}) =>
    new Promise<{ code: number | null; out: string }>((resolve, reject) => {
      const child = spawn('/usr/bin/bash', [INSTALL, ...args], {
        env: { PATH: bin, HOME: home, CONTROLLERDECK_TEST_ROOT: root, ...env },
        stdio: ['ignore', 'pipe', 'pipe'], // no terminal
        timeout: 15_000,
      });
      let out = '';
      child.stdout.on('data', (d: Buffer) => (out += d.toString()));
      child.stderr.on('data', (d: Buffer) => (out += d.toString()));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, out }));
    });
  const read = (path: string) => readFile(join(root, path), 'utf8').catch(() => undefined);
  /** The calls since the last time, without those that only look. */
  const calls = async () => {
    const all = ((await read('calls')) ?? '').split('\n').filter(Boolean);
    await writeFile(join(root, 'calls'), '');
    return all.filter((c) => !/show-environment|is-enabled|is-active|repoquery|-Si/.test(c));
  };
  return { root, home, bin, run, read, calls, put };
}

const RULE = 'etc/udev/rules.d/70-controllerdeck-uinput.rules';
const UNIT = 'home/.config/systemd/user/ydotoold.service';

describe('install.sh', () => {
  it.each([
    ['dnf', 'sudo dnf install -y ydotool android-tools brightnessctl'],
    [
      'apt-get',
      'sudo apt-get install -y ydotool adb android-sdk-platform-tools-common brightnessctl',
    ],
    [
      'pacman',
      'sudo pacman -S --needed --noconfirm ydotool android-tools android-udev brightnessctl',
    ],
  ] as const)(
    '%s: installs what is missing once, and nothing the second time',
    async (manager, line) => {
      const has = ALL.filter((c) => !['ydotool', 'ydotoold', 'adb', 'brightnessctl'].includes(c));
      const p = await pc({ manager, has });
      const first = await p.run(['--yes']);
      expect(first.out).toContain(`will be installed with ${manager}`);
      expect(first.code).toBe(0);
      expect(await p.calls()).toContain(line);
      expect(await p.read(RULE)).toMatch(/^KERNEL=="uinput".*TAG\+="uaccess"/);
      expect(await p.read('etc/modules-load.d/uinput.conf')).toBe('uinput\n');
      expect(await p.read(UNIT)).toContain(`ExecStart=${p.bin}/ydotoold --socket-path=%t/`);

      // Without --yes: there is nothing to ask.
      const second = await p.run();
      expect(second.code).toBe(0);
      expect(await p.calls()).toEqual([]);
      expect(second.out.split('\n').filter((l) => l && !l.startsWith('==>'))).toEqual([
        'already installed',
        'udev rule already there',
        'you already have access',
        'already running',
        'Claude Code not found; skipped (run this script again after installing it)',
        "skipped: this isn't GNOME",
      ]);
    },
  );

  it('changes nothing without a terminal to ask in', async () => {
    const p = await pc({ manager: 'dnf', has: ['ydotool', 'ydotoold'] });
    const r = await p.run();
    expect(r.code).toBe(2);
    expect(r.out).toContain('android-tools');
    expect(r.out).toContain('Nothing was changed');
    expect(await p.calls()).toEqual([]);
    expect(await p.read(RULE)).toBeUndefined();
    expect(await p.read(UNIT)).toBeUndefined();
  });

  it('an unknown distribution gets the list, and the rest is set up', async () => {
    const p = await pc({ has: ['ydotool', 'ydotoold', 'adb'] });
    const r = await p.run(['--yes']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('No package manager that this script knows');
    expect(r.out).toMatch(/playerctl +Media/);
    expect(await p.read(RULE)).toBeDefined();
    expect(await p.read(UNIT)).toBeDefined();
  });

  it('--no-packages leaves the packages alone', async () => {
    const p = await pc({ manager: 'dnf', has: ALL.filter((c) => c !== 'playerctl') });
    const r = await p.run(['--yes', '--no-packages']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/playerctl +Media/);
    expect((await p.calls()).filter((c) => c.includes('dnf'))).toEqual([]);
  });

  describe('ydotool before 1.x', () => {
    const has = ALL.filter((c) => !c.startsWith('ydotool') && c !== 'adb');

    it.each([
      ['0.1.8-3build1', true, /has version 0\.1\.8-3build1, and ControllerDeck needs 1\.x/],
      ['', true, /your package sources don't have it/],
      ['0.1.8-3build1', false, /has version 0\.1\.8/],
    ])('offers "%s" (lists there: %s): the rest is installed', async (offers, lists, why) => {
      const p = await pc({ manager: 'apt-get', has, offers, lists });
      const r = await p.run(['--yes']);
      expect(r.code).toBe(0);
      expect(r.out).toMatch(why);
      expect(await p.calls()).toContain(
        'sudo apt-get install -y adb android-sdk-platform-tools-common',
      );
      expect(await p.read(RULE)).toBeUndefined();
      expect(await p.read(UNIT)).toBeUndefined();
    });

    it('is recognised when it is installed, and left there', async () => {
      const p = await pc({ manager: 'apt-get' });
      await p.put(join(p.bin, 'ydotool'), '\x7fELF /tmp/.ydotool_socket', 0o755);
      const r = await p.run();
      expect(r.code).toBe(0);
      expect(r.out).toContain('is version 0.1.8, and ControllerDeck needs 1.x');
      expect(await p.calls()).toEqual([]);
    });
  });

  it('never replaces a unit that is not ours', async () => {
    const p = await pc({ manager: 'dnf' });
    const own = '[Service]\nExecStart=/opt/ydotoold\n';
    await p.put(join(p.root, UNIT), own);
    const r = await p.run(['--yes']);
    expect(r.code).toBe(0);
    expect(r.out).toContain("isn't from ControllerDeck, so it was left alone");
    expect(await p.read(UNIT)).toBe(own);
    expect(await p.calls()).not.toContain('systemctl --user enable ydotoold.service');
  });

  it('adds both Claude Code hooks and the extension on GNOME', async () => {
    const p = await pc({ manager: 'dnf' });
    const mine = { type: 'command', command: 'mine.sh' };
    const file = join(p.home, '.claude/settings.json');
    await p.put(file, JSON.stringify({ hooks: { PermissionRequest: [{ hooks: [mine] }] } }));
    const env = { XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' };
    expect((await p.run(['--yes'], env)).code).toBe(0);
    const hooks = JSON.stringify(JSON.parse(await readFile(file, 'utf8')).hooks.PermissionRequest);
    expect(hooks).toMatch(/mine\.sh.*claude-hook\.sh.*claude-ask\.sh/);
    const again = await p.run([], env);
    expect(again.out).toContain('hooks already set');
    expect(again.out).toContain('Already installed');
    expect(
      await readFile(
        join(p.home, '.local/share/gnome-shell/extensions/controllerdeck@local/metadata.json'),
        'utf8',
      ),
    ).toContain('controllerdeck@local');
  });

  it('installs nothing for the desktop on KDE, and says when Plasma is too old', async () => {
    const p = await pc({ manager: 'dnf' });
    const env = {
      XDG_CURRENT_DESKTOP: 'KDE',
      KDE_SESSION_VERSION: '6',
      XDG_SESSION_TYPE: 'wayland',
    };
    const good = await p.run(['--yes'], env);
    expect(good.code).toBe(0);
    expect(good.out).toContain('KDE Plasma needs nothing installed');
    expect(good.out).not.toContain('Plasma 6 on Wayland');
    const old = await p.run(['--yes'], { ...env, KDE_SESSION_VERSION: '5' });
    expect(old.code).toBe(0);
    expect(old.out).toContain('Plasma 6 on Wayland');
  });

  it('refuses unknown arguments', async () => {
    const p = await pc({});
    const r = await p.run(['--force']);
    expect(r.code).toBe(2);
    expect(r.out).toContain('install.sh [--yes] [--no-packages]');
  });
});
