import type { ClientMessage, ServerMessage } from '@controllerdeck/protocol';

// Test helper for the status store (state/status.ts): not used by the app.

/** A fake socket: records what is sent, lets the test deliver messages and state changes. */
export function fakeSocket() {
  const sent: ClientMessage[] = [];
  let onMsg: (m: ServerMessage) => void = () => {};
  let onSt: (s: string) => void = () => {};
  let open = true;
  return {
    sent,
    socket: {
      send: (m: ClientMessage) => (open ? (sent.push(m), true) : false),
      onMessage: (fn: (m: ServerMessage) => void) => ((onMsg = fn), () => {}),
      onState: (fn: (s: string) => void) => ((onSt = fn), () => {}),
    },
    deliver: (m: ServerMessage) => onMsg(m),
    helloOk: () => onMsg({ type: 'hello.ok', deviceId: 'dev' } as ServerMessage),
    /** `at`: the PC's clock when it was sent. */
    patch: (key: string, value: unknown, at?: number) =>
      onMsg({ type: 'state.patch', key, value, at } as ServerMessage),
    drop: () => {
      open = false;
      onSt('closed');
    },
    reopen: () => {
      open = true;
      onSt('open');
    },
  };
}

/** Lets the store's once-per-tick flush run. */
export const tick = () => new Promise<void>((r) => queueMicrotask(r));
