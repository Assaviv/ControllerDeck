/**
 * What the daemon uses of a connection to a phone, so the cable's WebSocket (`ws`, which fits
 * as it is) and the Bluetooth link (06/02) run through the same code.
 */
export interface DeckSocket {
  readonly OPEN: number;
  readonly readyState: number;
  send(text: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'message', listener: (raw: { toString(): string }, isBinary: boolean) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  once(event: 'close', listener: () => void): unknown;
  off(event: 'close', listener: () => void): unknown;
  /** Called when `hello` succeeds. Bluetooth has tighter limits until then. */
  authenticated?(): void;
}
