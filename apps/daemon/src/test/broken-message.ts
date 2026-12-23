import type { Duplex } from 'node:stream';
import dbus from 'dbus-next';

/** Sends a message that says it has a file handle and has none: dbus-next throws on reading it. */
export async function sendBroken(bus: dbus.MessageBus, destination: string): Promise<void> {
  await bus.call(
    new dbus.Message({
      destination: 'org.freedesktop.DBus',
      path: '/',
      interface: 'org.freedesktop.DBus',
      member: 'GetId',
    }),
  );
  const { stream } = (bus as unknown as { _connection: { stream: Duplex } })._connection;
  const write = stream.write.bind(stream) as (data: Buffer) => boolean;
  stream.write = ((data: Buffer) =>
    write(Buffer.from(data.toString('latin1').replace('g\0\x01u', 'g\0\x01h'), 'latin1'))) as never;
  bus.send(
    new dbus.Message({
      destination,
      path: '/',
      interface: 'a.b',
      member: 'C',
      signature: 'u',
      body: [0],
    }),
  );
}
