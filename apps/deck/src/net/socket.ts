import { ServerMessage, type ClientMessage, type Result } from '@controllerdeck/protocol';

export type ConnState = 'connecting' | 'open' | 'closed';

type Pending = { resolve: (r: Result) => void; reject: (e: Error) => void; timer: number };

const MAX_BACKOFF_MS = 5000;
const INVOKE_TIMEOUT_MS = 5000;
/** The daemon waits 60s for a prompt answer; give the waiting invoke a little longer. */
const PROMPT_WAIT_MS = 65_000;

/** One WebSocket to the daemon, reconnecting forever with capped exponential backoff. */
export class DeckSocket {
  state: ConnState = 'connecting';
  private ws: WebSocket | null = null;
  private attempt = 0;
  private retryTimer: number | undefined;
  private pending = new Map<string, Pending>();
  private stateListeners = new Set<(s: ConnState) => void>();
  private messageListeners = new Set<(m: ServerMessage) => void>();
  private openListeners = new Set<() => void>();

  constructor(private readonly url: string) {}

  start(): void {
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.retryNow);
    this.connect();
  }

  onState(fn: (s: ConnState) => void): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  onMessage(fn: (m: ServerMessage) => void): () => void {
    this.messageListeners.add(fn);
    return () => this.messageListeners.delete(fn);
  }

  /** Called after every (re)connect; used to send `hello`. */
  onOpen(fn: () => void): () => void {
    this.openListeners.add(fn);
    return () => this.openListeners.delete(fn);
  }

  send(msg: ClientMessage): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  /** Runs a saved tile. The daemon resolves its action from its own config. */
  invokeTile(tileId: string): Promise<Result> {
    return this.request((reqId) => ({ type: 'invoke', reqId, tileId }));
  }

  /** Runs a catalog connector directly (builder "test" button, 03/05). */
  invoke(connector: string, params: Record<string, unknown>): Promise<Result> {
    return this.request((reqId) => ({ type: 'invoke', reqId, connector, params }));
  }

  /** Sends a request and settles on the matching `result`, or rejects after 5s. */
  private request(build: (reqId: string) => ClientMessage): Promise<Result> {
    const reqId = crypto.randomUUID();
    return new Promise<Result>((resolve, reject) => {
      if (!this.send(build(reqId))) {
        reject(new Error('disconnected'));
        return;
      }
      const timer = window.setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error('timeout'));
      }, INVOKE_TIMEOUT_MS);
      this.pending.set(reqId, { resolve, reject, timer });
    });
  }

  private connect(): void {
    window.clearTimeout(this.retryTimer);
    if (this.ws) return;
    this.setState('connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(this.url || `${proto}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.setState('open');
      this.openListeners.forEach((fn) => fn());
    };
    ws.onmessage = (ev) => this.handleMessage(ev.data);
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      for (const [id, p] of this.pending) {
        window.clearTimeout(p.timer);
        p.reject(new Error('disconnected'));
        this.pending.delete(id);
      }
      this.setState('closed');
      const delay = Math.min(MAX_BACKOFF_MS, 250 * 2 ** this.attempt++);
      this.retryTimer = window.setTimeout(() => this.connect(), delay);
    };
  }

  private handleMessage(data: unknown): void {
    let json: unknown;
    try {
      json = JSON.parse(String(data));
    } catch {
      return;
    }
    const parsed = ServerMessage.safeParse(json);
    if (!parsed.success) return;
    const msg = parsed.data;
    if (msg.type === 'prompt.request') this.extendPending(PROMPT_WAIT_MS);
    if (msg.type === 'result') {
      const p = this.pending.get(msg.reqId);
      if (p) {
        window.clearTimeout(p.timer);
        this.pending.delete(msg.reqId);
        p.resolve(msg);
      }
    }
    this.messageListeners.forEach((fn) => fn(msg));
  }

  /** A prompt is open: the invoke behind it may take up to `ms` now. */
  private extendPending(ms: number): void {
    for (const [id, p] of this.pending) {
      window.clearTimeout(p.timer);
      p.timer = window.setTimeout(() => {
        this.pending.delete(id);
        p.reject(new Error('timeout'));
      }, ms);
    }
  }

  private setState(s: ConnState): void {
    this.state = s;
    this.stateListeners.forEach((fn) => fn(s));
  }

  private retryNow = () => {
    if (!this.ws) {
      this.attempt = 0;
      this.connect();
    }
  };

  private onVisible = () => {
    if (document.visibilityState === 'visible') this.retryNow();
  };
}

export const socket = new DeckSocket('');
