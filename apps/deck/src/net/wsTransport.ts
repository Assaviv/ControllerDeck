import type { Transport } from './transport';

/** The cable: a WebSocket to the daemon on localhost, which `adb reverse` carries over USB. */
export function wsTransport(url: string): Transport {
  return {
    open(events) {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(url || `${proto}://${location.host}/ws`);
      ws.onopen = () => events.onOpen();
      ws.onmessage = (ev) => events.onMessage(ev.data);
      ws.onclose = () => events.onClose();
      return {
        congested: false,
        send(text) {
          if (ws.readyState !== WebSocket.OPEN) return false;
          ws.send(text);
          return true;
        },
        close() {
          ws.close();
          return Promise.resolve();
        },
      };
    },
  };
}
