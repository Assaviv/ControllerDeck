import { homedir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { LOCKERS, type LockerName } from '@controllerdeck/protocol';
import { CANCELLED, ConnectorError } from '../../connectors/define.js';
import type { Session } from '../platform.js';
import type { LinuxDeps } from './index.js';

// Locking and screenshots on Sway and Hyprland (07/04), which leave both to other programs.

/** The deck waits 130 s for this connector. */
const SELECT_MS = 120_000;
const LOCK_UNIT = 'controllerdeck-lock.service';
const LOCK_MS = 3000;
const LOCK_CHECK_MS = 250;

export interface CompositorSessionDeps extends LinuxDeps {
  find: (name: string) => string | undefined;
  /** `settings.locker`, read on every use. */
  preferredLocker?: () => LockerName | undefined;
  /** Is the screen locked? Undefined when the desktop can't tell. */
  locked?: () => Promise<boolean | undefined>;
  env?: NodeJS.ProcessEnv;
}

type CompositorSession = Required<Pick<Session, 'lockers' | 'lock' | 'screenshot'>> &
  Pick<Session, 'noLock' | 'noScreenshot'>;

export function createCompositorSession(deps: CompositorSessionDeps): CompositorSession {
  const { find, env = process.env } = deps;
  const installed = () => LOCKERS.filter((name) => find(name));
  /** The programs below draw on the screen, so they need its name. */
  const tooEarly = () =>
    env.WAYLAND_DISPLAY ? undefined : 'Restart ControllerDeck: it started before the desktop';
  let selecting = false;

  return {
    get lockers() {
      return installed();
    },
    get noLock() {
      return installed().length > 0
        ? tooEarly()
        : `Install ${LOCKERS.join(' or ')} to lock the screen`;
    },
    get noScreenshot() {
      if (!find('grim')) return 'Install grim and slurp for screenshots';
      return (
        tooEarly() ??
        (find('slurp') ? undefined : { interactive: 'Install slurp to select an area' })
      );
    },

    lock: async () => {
      const names = installed();
      const chosen = deps.preferredLocker?.();
      // One that was uninstalled since: any other is better than none.
      const name = names.find((n) => n === chosen) ?? names[0];
      if (!name) throw new ConnectorError('No screen locker is installed');
      await startLocker(deps, name, find(name)!, env);
    },

    /**
     * Not through the portal: those of Sway and Hyprland start these same two programs, and one
     * that can't doesn't say what is missing. Both report how it ended.
     */
    screenshot: async (mode) => {
      const area: string[] = [];
      if (mode === 'interactive') {
        // It is on the screen: pressing the button again must not open a second one.
        if (selecting) throw new ConnectorError(CANCELLED);
        selecting = true;
        try {
          area.push('-g', await selectArea(deps));
        } finally {
          selecting = false;
        }
      }
      // Without a file name it saves in the pictures folder, or here when there is none.
      await deps.exec('grim', area, { cwd: homedir() });
    },
  };
}

async function selectArea({ exec }: LinuxDeps): Promise<string> {
  try {
    const area = (await exec('slurp', [], { timeoutMs: SELECT_MS })).stdout.trim();
    if (!/^-?\d+,-?\d+ \d+x\d+$/.test(area)) throw new Error('slurp: no area');
    return area;
  } catch (err) {
    const { stderr, timedOut } = err as { stderr?: unknown; timedOut?: boolean };
    if (timedOut || /cancelled/i.test(String(stderr))) throw new ConnectorError(CANCELLED);
    throw err;
  }
}

/**
 * Starts the locker as a service of its own. As our child it would end with the daemon, and a
 * screen whose locker ends stays locked for good. Resolves only when the screen is locked.
 */
async function startLocker(
  { exec, run, locked }: CompositorSessionDeps,
  name: LockerName,
  path: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  const running = () =>
    run('systemctl', ['--user', 'is-active', '--quiet', LOCK_UNIT]).then(
      () => true,
      () => false,
    );
  if (await running()) return; // Locked by an earlier press.
  // The user's systemd may not know the screen, but we do.
  const screen = ['WAYLAND_DISPLAY', 'XDG_CURRENT_DESKTOP', 'HYPRLAND_INSTANCE_SIGNATURE'].flatMap(
    (key) => (env[key] ? [`--setenv=${key}=${env[key]}`] : []),
  );
  // `swaylock -f` returns once the screen is locked, and with an error when it can't be.
  // hyprlock has nothing like it.
  const forks = name === 'swaylock';
  try {
    await exec('systemd-run', [
      ...['--user', '--collect', '--quiet', `--unit=${LOCK_UNIT}`],
      `--service-type=${forks ? 'forking' : 'exec'}`,
      ...[...screen, '--', path, ...(forks ? ['-f'] : [])],
    ]);
    if (forks) return;
    for (let waited = 0; waited < LOCK_MS; waited += LOCK_CHECK_MS) {
      await sleep(LOCK_CHECK_MS);
      if (!(await running())) break;
      const answer = await locked?.();
      if (answer) return;
      // Nobody can tell: it ends within moments when it can't lock.
      if (answer === undefined && waited >= LOCK_MS / 2) return;
    }
  } catch {
    // Said below, without the details, which are in the log of the service.
  }
  throw new ConnectorError(`${name} could not lock the screen`);
}
