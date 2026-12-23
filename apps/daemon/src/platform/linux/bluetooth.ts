import { BLUETOOTH_SERVICE_UUID } from '@controllerdeck/protocol';
import type { Piper } from '../../exec.js';
import type { Bluetooth } from '../platform.js';

/** Fedora's own Python: python3-dbus and python3-gobject belong to it, not to one from mise. */
const PYTHON = '/usr/bin/python3';

/**
 * Node has no RFCOMM sockets, so one long-lived Python helper owns them, like the trackpad's
 * ydotoold helper (05/05). It registers our service with BlueZ, accepts the phone, and copies
 * bytes between it and its own stdin/stdout. It never looks inside them.
 *
 * Both pipes carry frames: kind (1 byte), link number (4), payload length (4), payload.
 * Every connection gets a new link number, so bytes of an old one can't pass for a new one's.
 *
 *   to the daemon   S state (`BluetoothState`)   E why it gives up (text, for the log)
 *                   O link opened   D data   C link closed
 *   to the helper   D data   C hang up, once what was sent before it is out
 *
 * Everything runs in one GLib loop and the phone's socket never blocks, so a stuck phone can't
 * hold up a new connection or the exit. It exits when its stdin closes.
 */
export const HELPER_SCRIPT = String.raw`
import errno, os, socket, struct, sys

def tell(kind, link=0, data=b""):
    data = struct.pack(">cII", kind, link, len(data)) + data
    while data:
        data = data[os.write(1, data):]

try:
    import dbus, dbus.service
    from dbus.mainloop.glib import DBusGMainLoop
    from gi.repository import GLib
except ImportError:
    tell(b"S", 0, b"missing-packages")
    sys.exit(0)

UUID = sys.argv[1]
PATH = "/local/controllerdeck/bluetooth"
ADAPTER = "org.bluez.Adapter1"
HANG_UP_MS = 1000

DBusGMainLoop(set_as_default=True)
loop = GLib.MainLoop()
bus = dbus.SystemBus()
link = None
links = 0
leaving = False

class Link:
    def __init__(self, number, fd):
        self.number = number
        self.sock = socket.socket(fileno=fd)
        self.sock.setblocking(False)
        self.out = b""
        self.open = True
        self.closing = False
        self.reading = GLib.io_add_watch(
            fd, GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, self.read)
        self.writing = 0
        tell(b"O", number)

    def read(self, *_):
        try:
            data = self.sock.recv(65536)
        except BlockingIOError:
            return True
        except OSError:
            data = b""
        if data:
            tell(b"D", self.number, data)
        else:
            self.close()
        return self.open

    def write(self, data):
        self.out += data
        if not self.writing:
            self.flush()

    def flush(self, *_):
        try:
            while self.out:
                self.out = self.out[self.sock.send(self.out):]
        except BlockingIOError:
            if not self.writing:
                self.writing = GLib.io_add_watch(
                    self.sock.fileno(), GLib.PRIORITY_DEFAULT, GLib.IO_OUT, self.flush)
            return True
        except OSError:
            self.close()
            return False
        self.writing = 0
        return False

    # The phone hangs up when it has read the last frame; one that doesn't is cut off.
    def hang_up(self):
        self.closing = True
        GLib.timeout_add(HANG_UP_MS, self.close)

    def close(self):
        global link
        if self.open:
            self.open = False
            GLib.source_remove(self.reading)
            if self.writing:
                GLib.source_remove(self.writing)
            # BlueZ keeps a copy of the socket, so closing ours alone would leave the phone connected.
            try:
                self.sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            self.sock.close()
            link = None
            tell(b"C", self.number)
            if leaving:
                loop.quit()
        return False

class Profile(dbus.service.Object):
    @dbus.service.method("org.bluez.Profile1", in_signature="oha{sv}", out_signature="")
    def NewConnection(self, device, fd, properties):
        global link, links
        fd = fd.take()
        if leaving:
            os.close(fd)
            return
        # The newest wins: a phone that dropped and came back isn't blocked by its dead link.
        if link:
            link.close()
        links += 1
        link = Link(links, fd)

    @dbus.service.method("org.bluez.Profile1", in_signature="o", out_signature="")
    def RequestDisconnection(self, device):
        if link:
            link.close()

    @dbus.service.method("org.bluez.Profile1", in_signature="", out_signature="")
    def Release(self):
        pass

profile = Profile(bus, PATH)
running = False
registered = False

def bluez(path, interface):
    return dbus.Interface(bus.get_object("org.bluez", path), interface)

# BlueZ only logs it when the channel is taken: RegisterProfile succeeds and nothing listens.
# So look for a free one first.
def free_channel(adapters):
    for channel in range(22, 31):
        for adapter in adapters:
            if "Address" not in adapter:
                continue
            with socket.socket(
                    socket.AF_BLUETOOTH, socket.SOCK_STREAM, socket.BTPROTO_RFCOMM) as s:
                try:
                    s.bind((str(adapter["Address"]), channel))
                except OSError as e:
                    if e.errno == errno.EADDRINUSE:
                        break
        else:
            return channel
    return 22

def check():
    global registered
    # Without this, asking BlueZ anything would start its service.
    if not running:
        return tell(b"S", 0, b"no-adapter")
    objects = bluez("/", "org.freedesktop.DBus.ObjectManager").GetManagedObjects()
    adapters = [o[ADAPTER] for o in objects.values() if ADAPTER in o]
    if not adapters:
        return tell(b"S", 0, b"no-adapter")
    if not registered:
        bluez("/org/bluez", "org.bluez.ProfileManager1").RegisterProfile(PATH, UUID, {
            "Name": "ControllerDeck",
            "Role": "server",
            "Channel": dbus.UInt16(free_channel(adapters)),
            "RequireAuthentication": dbus.Boolean(True),
            "RequireAuthorization": dbus.Boolean(False),
        })
        registered = True
    on = any(a.get("Powered") for a in adapters)
    tell(b"S", 0, b"waiting" if on else b"adapter-off")

def refresh(*_):
    if leaving:
        return
    try:
        check()
    except dbus.DBusException as e:
        tell(b"E", 0, str(e).encode())
        os._exit(1)  # the daemon starts a new helper

def owner_changed(owner):
    global running, registered
    running = bool(owner)
    registered = False
    refresh()

def interfaces_changed(path, interfaces):
    if ADAPTER in interfaces:
        refresh()

commands = b""

def command(*_):
    global commands, leaving
    data = os.read(0, 65536)
    if not data:
        leaving = True
        if registered:
            try:
                bluez("/org/bluez", "org.bluez.ProfileManager1").UnregisterProfile(PATH)
            except dbus.DBusException:
                pass
        if not (link and link.closing):
            loop.quit()
        return False
    commands += data
    while len(commands) >= 9:
        kind, number, length = struct.unpack(">cII", commands[:9])
        if len(commands) < 9 + length:
            break
        payload, commands = commands[9:9 + length], commands[9 + length:]
        if link and link.number == number:
            if kind == b"D":
                link.write(payload)
            elif kind == b"C":
                link.hang_up()
    return True

GLib.io_add_watch(0, GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP, command)
manager = "org.freedesktop.DBus.ObjectManager"
bus.add_signal_receiver(interfaces_changed, "InterfacesAdded", manager, "org.bluez")
bus.add_signal_receiver(interfaces_changed, "InterfacesRemoved", manager, "org.bluez")
bus.add_signal_receiver(
    refresh, "PropertiesChanged", "org.freedesktop.DBus.Properties", "org.bluez", arg0=ADAPTER)
bus.watch_name_owner("org.bluez", owner_changed)
loop.run()
`;

export const createBluetooth = (pipe: Piper): Bluetooth => ({
  start: (onOutput) => pipe(PYTHON, ['-I', '-c', HELPER_SCRIPT, BLUETOOTH_SERVICE_UUID], onOutput),
});
