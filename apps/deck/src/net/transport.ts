// What the socket needs from a connection, whichever pipe it runs over (06/03).

export type TransportKind = 'usb' | 'bluetooth';

export interface LinkEvents {
  onOpen(): void;
  onMessage(data: unknown): void;
  /** Called once, also when opening failed. Never while `open()` is still running. */
  onClose(): void;
}

/** One connection, or an attempt at one. It is not reused after `onClose`. */
export interface Link {
  /** False when the link isn't open. */
  send(text: string): boolean;
  /** Settles when the other side can no longer hear this link. */
  close(): Promise<void>;
  /** Earlier messages are still on their way: streams should merge instead of sending more. */
  readonly congested: boolean;
}

export interface Transport {
  open(events: LinkEvents): Link;
}
