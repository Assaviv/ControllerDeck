// On a *private* dbus-daemon with a fake portal: the real one would open the screenshot tool.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import dbus from 'dbus-next';
import { interactiveScreenshot, PORTAL_NAME, PORTAL_PATH } from './portal.js';

// No <servicedir>: the standard session config would start the real portal on this bus.
const CONFIG = `<busconfig><type>session</type><listen>unix:tmpdir=/tmp</listen>
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`;

const hasDbusDaemon = spawnSync('dbus-daemon', ['--version']).status === 0;

describe.skipIf(!hasDbusDaemon)('interactiveScreenshot', () => {
  let daemon: ChildProcess;
  let address: string;
  let dir: string;
  let portal: dbus.MessageBus;
  /** How the user ends the tool; null = they leave it open. */
  let code: number | null = 0;
  let options: Record<string, dbus.Variant> = {};
  const connect = () => dbus.sessionBus({ busAddress: address });

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cd-portal-'));
    const config = join(dir, 'bus.conf');
    await writeFile(config, CONFIG);
    daemon = spawn('dbus-daemon', [`--config-file=${config}`, '--nofork', '--print-address=1'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    address = await new Promise<string>((resolve) =>
      daemon.stdout!.once('data', (d: Buffer) => resolve(d.toString().trim())),
    );
    portal = connect();
    portal.addMethodHandler((m: dbus.Message) => {
      if (m.member !== 'Screenshot') return false;
      options = m.body[1] as typeof options;
      const sender = m.sender!.slice(1).replaceAll('.', '_');
      const path = `${PORTAL_PATH}/request/${sender}/${options.handle_token!.value}`;
      portal.send(dbus.Message.newMethodReturn(m, 'o', [path]));
      if (code !== null)
        portal.send(
          dbus.Message.newSignal(path, 'org.freedesktop.portal.Request', 'Response', 'ua{sv}', [
            code,
            {},
          ]),
        );
      return true;
    });
  });
  afterAll(async () => {
    portal.disconnect();
    daemon.kill();
    await rm(dir, { recursive: true });
  });

  it('fails without a portal', async () => {
    expect(await interactiveScreenshot(2000, connect())).toBe('failed');
  });

  it('reports how it ended', async () => {
    await portal.requestName(PORTAL_NAME, 0);
    expect(await interactiveScreenshot(2000, connect())).toBe('taken');
    expect(options.interactive!.value).toBe(true);
    code = 1;
    expect(await interactiveScreenshot(2000, connect())).toBe('cancelled');
    code = 2;
    expect(await interactiveScreenshot(2000, connect())).toBe('failed');
    code = null;
    expect(await interactiveScreenshot(100, connect())).toBe('cancelled');
  });
});
