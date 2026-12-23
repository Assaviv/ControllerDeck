// The real Python helper against a fake BlueZ on a *private* dbus-daemon, never the system bus.
// A "phone" is a unix socket: the fake BlueZ hands each connection to the helper, as BlueZ does
// with an RFCOMM one. The fake adapter has no address, so the helper opens no Bluetooth socket.
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BLUETOOTH_SERVICE_UUID } from '@controllerdeck/protocol';
import { pipe, type PipeProcess } from '../../exec.js';
import { HELPER_SCRIPT } from './bluetooth.js';
import { helperFrame, helperFrames } from '../../bluetooth/service.js';

const PYTHON = '/usr/bin/python3';
const available =
  spawnSync('dbus-daemon', ['--version']).status === 0 &&
  spawnSync(PYTHON, ['-I', '-c', 'import dbus; from gi.repository import GLib']).status === 0;

/** argv: the unix socket phones connect to. stdin: `on`, `off`, `remove`, `add`. */
const FAKE_BLUEZ = String.raw`
import os, socket, sys
import dbus, dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

ADAPTER = "org.bluez.Adapter1"
DBusGMainLoop(set_as_default=True)
bus = dbus.SystemBus()
powered, present, client, kept = True, True, None, []

def say(*a): print(*a, flush=True)

class Root(dbus.service.Object):
    @dbus.service.method("org.freedesktop.DBus.ObjectManager", out_signature="a{oa{sa{sv}}}")
    def GetManagedObjects(self):
        return {"/org/bluez/hci0": {ADAPTER: {"Powered": powered}}} if present else dbus.Dictionary(
            {}, signature="oa{sa{sv}}")
    @dbus.service.signal("org.freedesktop.DBus.ObjectManager", signature="oa{sa{sv}}")
    def InterfacesAdded(self, path, interfaces): pass
    @dbus.service.signal("org.freedesktop.DBus.ObjectManager", signature="oas")
    def InterfacesRemoved(self, path, interfaces): pass

class Manager(dbus.service.Object):
    @dbus.service.method("org.bluez.ProfileManager1", in_signature="osa{sv}", sender_keyword="who")
    def RegisterProfile(self, path, uuid, options, who):
        global client
        client = dbus.Interface(bus.get_object(who, path), "org.bluez.Profile1")
        say("registered", uuid, options["Role"], options["Channel"],
            options["RequireAuthentication"], options["RequireAuthorization"])
    @dbus.service.method("org.bluez.ProfileManager1", in_signature="o")
    def UnregisterProfile(self, path): say("unregistered")

class Adapter(dbus.service.Object):
    @dbus.service.signal("org.freedesktop.DBus.Properties", signature="sa{sv}as")
    def PropertiesChanged(self, interface, changed, gone): pass

root, manager, adapter = Root(bus, "/"), Manager(bus, "/org/bluez"), Adapter(bus, "/org/bluez/hci0")
server = socket.socket(socket.AF_UNIX)
server.bind(sys.argv[1])
server.listen()

def phone(*_):
    s, _ = server.accept()
    kept.append(s)  # BlueZ keeps its copy too
    client.NewConnection("/org/bluez/hci0/dev", dbus.types.UnixFd(s.fileno()), {},
        reply_handler=lambda: None, error_handler=lambda e: say("error", e),
        signature="oha{sv}")
    return True

def command(*_):
    global powered, present
    line = os.read(0, 100).decode().strip()
    if not line: os._exit(0)
    if line in ("on", "off"):
        powered = line == "on"
        adapter.PropertiesChanged(ADAPTER, {"Powered": powered}, [])
    if line == "remove":
        present = False
        root.InterfacesRemoved("/org/bluez/hci0", [ADAPTER])
    if line == "add":
        present = True
        root.InterfacesAdded("/org/bluez/hci0", {ADAPTER: {"Powered": powered}})
    return True

GLib.io_add_watch(server.fileno(), GLib.PRIORITY_DEFAULT, GLib.IO_IN, phone)
GLib.io_add_watch(0, GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP, command)
name = dbus.service.BusName("org.bluez", bus)
say("ready")
GLib.MainLoop().run()
`;

describe.runIf(available)('Bluetooth helper (python)', () => {
  const before = process.env.DBUS_SYSTEM_BUS_ADDRESS;
  let dir: string;
  let bus: ChildProcessWithoutNullStreams;
  let bluez: ChildProcessWithoutNullStreams | undefined;
  let bluezSaid = '';
  let proc: PipeProcess | undefined;
  let frames: [string, number, Buffer][] = [];
  let phones: Socket[] = [];
  let n = 0;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cd-bt-'));
    // First to a bus that doesn't exist, so a failure below can never reach the real one.
    process.env.DBUS_SYSTEM_BUS_ADDRESS = `unix:path=${join(dir, 'none')}`;
    bus = spawn('dbus-daemon', ['--session', '--nofork', '--print-address=1']);
    const [address] = (await once(bus.stdout, 'data')) as [Buffer];
    process.env.DBUS_SYSTEM_BUS_ADDRESS = address.toString().trim();
  });
  afterEach(async () => {
    phones.forEach((p) => p.destroy());
    phones = [];
    proc?.kill();
    await proc?.exited;
    proc = undefined;
    if (bluez) await stopBluez();
  });
  afterAll(async () => {
    bus.kill();
    if (before === undefined) delete process.env.DBUS_SYSTEM_BUS_ADDRESS;
    else process.env.DBUS_SYSTEM_BUS_ADDRESS = before;
    await rm(dir, { recursive: true, force: true });
  });

  const path = () => join(dir, `phone-${n}`);
  const startBluez = async () => {
    n++;
    bluezSaid = '';
    bluez = spawn(PYTHON, ['-I', '-c', FAKE_BLUEZ, path()]);
    bluez.stdout.on('data', (d: Buffer) => (bluezSaid += d.toString()));
    await expect.poll(() => bluezSaid, { timeout: 5000 }).toContain('ready');
  };
  const stopBluez = async () => {
    const gone = once(bluez!, 'exit');
    bluez!.stdin.end();
    await gone;
    bluez = undefined;
  };
  const start = () => {
    frames = [];
    proc = pipe(
      PYTHON,
      ['-I', '-c', HELPER_SCRIPT, BLUETOOTH_SERVICE_UUID],
      helperFrames((kind, link, data) => void frames.push([kind, link, Buffer.from(data)])),
    );
    return proc;
  };
  const states = () => frames.filter((f) => f[0] === 'S').map((f) => f[2].toString());
  const has = (kind: string, link: number) =>
    expect
      .poll(() => frames.some((f) => f[0] === kind && f[1] === link), { timeout: 5000 })
      .toBe(true);
  const received = (link: number) =>
    Buffer.concat(frames.filter((f) => f[0] === 'D' && f[1] === link).map((f) => f[2]));
  const waiting = () => expect.poll(() => states().at(-1), { timeout: 5000 }).toBe('waiting');
  const phone = async () => {
    const s = connect({ path: path(), allowHalfOpen: false });
    s.on('error', () => {});
    phones.push(s);
    await once(s, 'connect');
    return s;
  };

  it('registers with the options that worked in 06/01, and follows the adapter', async () => {
    await startBluez();
    start();
    await waiting();
    expect(bluezSaid).toContain(`registered ${BLUETOOTH_SERVICE_UUID} server 22 1 0`);
    for (const [command, state] of [
      ['off', 'adapter-off'],
      ['on', 'waiting'],
      ['remove', 'no-adapter'],
      ['add', 'waiting'],
    ]) {
      bluez!.stdin.write(command!);
      await expect.poll(() => states().at(-1), { timeout: 5000 }).toBe(state);
    }
    expect(bluezSaid.match(/registered/g)).toHaveLength(1);
  });

  it('waits for BlueZ, and registers again after it restarted', async () => {
    start();
    await expect.poll(states, { timeout: 5000 }).toEqual(['no-adapter']);
    await startBluez();
    await waiting();
    await stopBluez();
    await expect.poll(() => states().at(-1), { timeout: 5000 }).toBe('no-adapter');
    await startBluez();
    await waiting();
    expect(bluezSaid).toContain('registered');
  });

  it('copies bytes both ways, and a new connection replaces the old one', async () => {
    await startBluez();
    const helper = start();
    await waiting();
    const a = await phone();
    await has('O', 1);
    const up = Buffer.alloc(200_000, 'up');
    const down = Buffer.alloc(200_000, 'down');
    let got = Buffer.alloc(0);
    a.on('data', (d) => (got = Buffer.concat([got, d])));
    a.write(up);
    helper.write(helperFrame('D', 1, down));
    await expect.poll(() => received(1).length, { timeout: 5000 }).toBe(up.length);
    await expect.poll(() => got.length, { timeout: 5000 }).toBe(down.length);
    expect(received(1).equals(up) && got.equals(down)).toBe(true);

    const aClosed = once(a, 'close');
    const b = await phone();
    await has('O', 2);
    await aClosed;
    const kinds = frames.filter((f) => f[0] === 'O' || f[0] === 'C').map((f) => [f[0], f[1]]);
    expect(kinds).toEqual([
      ['O', 1],
      ['C', 1],
      ['O', 2],
    ]);
    // Written for the old link: must not reach the new phone.
    helper.write(helperFrame('D', 1, Buffer.from('old')));
    helper.write(helperFrame('D', 2, Buffer.from('new')));
    const [first] = (await once(b, 'data')) as [Buffer];
    expect(first.toString()).toBe('new');
    b.destroy();
    await has('C', 2);
  });

  it('hangs up after what was sent before is out, and leaves when stdin closes', async () => {
    await startBluez();
    const helper = start();
    await waiting();
    const a = await phone();
    await has('O', 1);
    let got = '';
    a.on('data', (d: Buffer) => (got += d.toString()));
    const closed = once(a, 'close');
    helper.write(helperFrame('D', 1, Buffer.from('bye')));
    helper.write(helperFrame('C', 1));
    helper.end();
    await closed;
    expect(got).toBe('bye');
    expect((await helper.exited).exitCode).toBe(0);
    expect(bluezSaid).toContain('unregistered');
  });

  it('a phone that stopped reading blocks neither a new one nor the exit', async () => {
    await startBluez();
    const helper = start();
    await waiting();
    const stuck = await phone();
    stuck.pause();
    await has('O', 1);
    helper.write(helperFrame('D', 1, Buffer.alloc(5_000_000)));
    stuck.write('still heard');
    await expect.poll(() => received(1).toString(), { timeout: 5000 }).toBe('still heard');
    const b = await phone();
    await has('O', 2);
    b.pause();
    helper.write(helperFrame('D', 2, Buffer.alloc(5_000_000)));
    const startedAt = performance.now();
    helper.end();
    expect((await helper.exited).exitCode).toBe(0);
    expect(performance.now() - startedAt).toBeLessThan(2000);
  });
});
