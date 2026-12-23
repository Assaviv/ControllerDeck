import type { Duplex } from 'node:stream';
import type dbus from 'dbus-next';

/**
 * The library reads messages in a listener on its socket, and throws there when one is broken
 * (a file handle that isn't there). Any program could send such a message and end the daemon, so
 * that error ends only this connection. `broken` is also called when the connection closes.
 */
export function guardStream(bus: dbus.MessageBus, broken: (err?: Error) => void): void {
  const { stream } = (bus as unknown as { _connection: { stream: Duplex } })._connection;
  const emit = stream.emit.bind(stream) as (event: string, ...args: unknown[]) => boolean;
  stream.emit = (event: string, ...args: unknown[]) => {
    try {
      return emit(event, ...args);
    } catch (err) {
      broken(err as Error);
      return true;
    }
  };
  stream.on('close', () => broken());
}
