import { ServerMessage, type ClientMessage, type Result } from '@controllerdeck/protocol';
import type { ConnectionMode } from '../device/settings';
import { cableAnswers, connectionStore, kindsFor, updateApp } from './connection';
import { bluetoothGranted, bluetoothSupported, choosePc, serialTransport } from './serialTransport';
import { DEFAULT_INVOKE_TIMEOUT_MS } from './timeouts';
import type { Link, Transport, TransportKind } from './transport';
import { wsTransport } from './wsTransport';

export type ConnState = 'connecting' | 'open' | 'closed';

type Pending = { resolve: (r: Result) => void; reject: (e: Error) => void; timer: number };

const MAX_BACKOFF_MS = 5000;
/** The daemon waits 60s for a prompt answer; give the waiting invoke a little longer. */
const PROMPT_WAIT_MS = 65_000;
/** A cable that neither answers nor fails within this gives way to Bluetooth, if there is one. */
const ANSWER_MS = 3000;
/** On Bluetooth in `auto`: how often to look for the cable. By cable: how long it may be silent. */
const CABLE_CHECK_MS = 5000;
/** Not a connector: the daemon refuses it at once, and any answer shows that it is still there. */
const PROBE = 'deck.probe';

/**
 * The one connection to the daemon, by cable or Bluetooth (`connection.ts` says which),
 * reconnecting forever with capped exponential backoff.
 */
export class DeckSocket {
  state: ConnState = 'connecting';
  /** Set by the app: something is going on that a change of connection would disturb. */
  busy: () => boolean = () => false;
  private readonly transports: Record<TransportKind, Transport>;
  private link: Link | null = null;
  private kind: TransportKind = 'usb';
  /** `hello.ok` seen on this link. */
  private ready = false;
  /** The previous link is still being closed. */
  private closing = false;
  private started = false;
  private answerTimer: number | undefined;
  /** When the PC last said something on this link. */
  private heardAt = 0;
  private probing: Link | null = null;
  /** Ends the current link as if it had closed by itself. */
  private lost: () => void = () => {};
  private attempt = 0;
  private retryTimer: number | undefined;
  private pending = new Map<string, Pending>();
  private stateListeners = new Set<(s: ConnState) => void>();
  private messageListeners = new Set<(m: ServerMessage) => void>();
  private openListeners = new Set<() => void>();

  constructor(url: string) {
    this.transports = { usb: wsTransport(url), bluetooth: serialTransport() };
  }

  start(): void {
    if (!this.started) {
      window.setInterval(() => {
        void this.checkCable();
        void this.checkAlive();
      }, CABLE_CHECK_MS);
    }
    this.started = true;
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.retryNow);
    this.connect();
    void this.checkGranted();
  }

  /** The phone's connection setting. Call before `start()`, and when it changes. */
  setMode(mode: ConnectionMode): void {
    if (mode === connectionStore.getState().mode) return;
    connectionStore.setState({ mode });
    if (!this.started) return;
    void this.checkGranted();
    if (!this.link || !kindsFor(connectionStore.getState()).includes(this.kind)) this.switchLink();
  }

  /** Chrome's Bluetooth list, to choose the PC. Call from a tap. False when none was chosen. */
  async choose(): Promise<boolean> {
    if (!(await choosePc())) return false;
    connectionStore.setState({ granted: true });
    this.retryNow();
    return true;
  }

  /**
   * The connection is slower than what is being sent. Streams where only the latest matters
   * (trackpad, sliders) hold back and merge until it is false. Never true over the cable.
   */
  get congested(): boolean {
    return this.link?.congested ?? false;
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
    return this.link?.send(JSON.stringify(msg)) ?? false;
  }

  /**
   * Runs a saved tile. The daemon resolves its action from its own config.
   * `timeoutMs` comes from `invokeTimeoutMs(tile.action)` for long-running connectors.
   */
  invokeTile(tileId: string, timeoutMs = DEFAULT_INVOKE_TIMEOUT_MS): Promise<Result> {
    return this.request((reqId) => ({ type: 'invoke', reqId, tileId }), timeoutMs);
  }

  /** Runs a catalog connector directly (builder "test" button, 03/05). */
  invoke(
    connector: string,
    params: Record<string, unknown>,
    timeoutMs = DEFAULT_INVOKE_TIMEOUT_MS,
  ): Promise<Result> {
    return this.request((reqId) => ({ type: 'invoke', reqId, connector, params }), timeoutMs);
  }

  /** Sends a request and settles on the matching `result`, or rejects after `timeoutMs`. */
  private request(build: (reqId: string) => ClientMessage, timeoutMs: number): Promise<Result> {
    const reqId = crypto.randomUUID();
    return new Promise<Result>((resolve, reject) => {
      if (!this.send(build(reqId))) {
        reject(new Error('disconnected'));
        return;
      }
      const timer = window.setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error('timeout'));
      }, timeoutMs);
      this.pending.set(reqId, { resolve, reject, timer });
    });
  }

  private connect(): void {
    window.clearTimeout(this.retryTimer);
    if (this.link || this.closing) return;
    this.setState('connecting');
    this.open(kindsFor(connectionStore.getState())[0]!);
  }

  /** What to try when `kind` can't be reached; undefined when it was the last. */
  private after(kind: TransportKind): TransportKind | undefined {
    const kinds = kindsFor(connectionStore.getState());
    return kinds[kinds.indexOf(kind) + 1];
  }

  private open(kind: TransportKind): void {
    let opened = false;
    const onClose = () => {
      if (this.link !== link) return;
      const next = opened ? undefined : this.after(kind);
      const wasReady = this.ready;
      this.forgetLink();
      if (next) return this.open(next);
      this.setState('closed');
      void this.checkGranted();
      // The cable was pulled out: go to Bluetooth now. Only after a working connection, so a
      // PC that refuses us right after connecting is not asked again and again without pause.
      if (wasReady && this.after(kind)) return this.connect();
      const delay = Math.min(MAX_BACKOFF_MS, 250 * 2 ** this.attempt++);
      this.retryTimer = window.setTimeout(() => this.connect(), delay);
    };
    const link = this.transports[kind].open({
      onOpen: () => {
        if (this.link !== link) return;
        opened = true;
        window.clearTimeout(this.answerTimer);
        this.attempt = 0;
        connectionStore.setState({ active: kind });
        this.setState('open');
        this.openListeners.forEach((fn) => fn());
      },
      onMessage: (data) => {
        if (this.link !== link) return;
        this.heardAt = Date.now();
        this.handleMessage(data);
      },
      onClose,
    });
    this.link = link;
    this.lost = onClose;
    this.kind = kind;
    this.answerTimer = window.setTimeout(() => {
      const next = this.after(kind);
      if (!next) return;
      this.forgetLink();
      void link.close();
      this.open(next);
    }, ANSWER_MS);
  }

  /** The link is gone or no longer wanted. Whatever waits for an answer fails; nothing is resent. */
  private forgetLink(): void {
    window.clearTimeout(this.answerTimer);
    this.link = null;
    this.ready = false;
    connectionStore.setState({ active: null });
    for (const [id, p] of this.pending) {
      window.clearTimeout(p.timer);
      p.reject(new Error('disconnected'));
      this.pending.delete(id);
    }
  }

  /** Leaves the current link for another. The old one is closed before the new one opens. */
  private switchLink(): void {
    const old = this.link;
    if (!old) return this.retryNow();
    this.forgetLink();
    this.attempt = 0;
    this.closing = true;
    this.setState('connecting');
    void old.close().then(() => {
      this.closing = false;
      this.connect();
    });
  }

  /** On Bluetooth in `auto`: back to the cable once it answers and nobody would notice. */
  private checkCable = async () => {
    const link = this.link;
    const canSwitch = () =>
      this.link === link &&
      link !== null &&
      this.kind === 'bluetooth' &&
      connectionStore.getState().mode === 'auto' &&
      document.visibilityState === 'visible' &&
      this.pending.size === 0 &&
      // Connected but not signed in: a pairing code may be on its way.
      (this.state !== 'open' || this.ready) &&
      !this.busy();
    if (canSwitch() && (await cableAnswers()) && canSwitch()) this.switchLink();
  };

  /**
   * A cable pulled out isn't always reported: the WebSocket can stay "open" with nobody at the
   * other end. After a silence, ask something; no answer means it is gone. Asked over the link
   * itself, because a cable that is back in answers new requests while the old link stays dead.
   * Bluetooth has its own ping (serialTransport).
   */
  private checkAlive = async () => {
    const link = this.link;
    if (!link || this.kind !== 'usb' || !this.ready || this.probing === link) return;
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - this.heardAt < CABLE_CHECK_MS) return;
    this.probing = link;
    const asked = Date.now();
    await this.invoke(PROBE, {}, ANSWER_MS).catch(() => {});
    if (this.probing === link) this.probing = null;
    if (this.link !== link || this.heardAt >= asked) return;
    void link.close();
    this.lost();
  };

  /** Asks Chrome whether a PC was chosen; if that is news, tries it at once. */
  private async checkGranted(): Promise<void> {
    if (connectionStore.getState().mode === 'usb' || !bluetoothSupported()) return;
    const granted = await bluetoothGranted();
    const before = connectionStore.getState();
    if (granted === before.granted || before.mode === 'usb') return;
    connectionStore.setState({ granted });
    if (granted && this.state === 'closed') this.retryNow();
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
    if (msg.type === 'hello.ok') {
      this.ready = true;
      connectionStore.setState({ outdated: false });
    }
    if (msg.type === 'error' && msg.code === 'version_mismatch') this.tooOld();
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

  /**
   * The app comes from the phone's cache, so over Bluetooth it can be older than the daemon.
   * Only the cable brings a new one: keep looking for that, slowly.
   */
  private tooOld(): void {
    if (this.kind === 'bluetooth') connectionStore.setState({ outdated: true });
    if (!connectionStore.getState().outdated) return;
    this.attempt = Infinity; // the longest delay
    void updateApp();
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

  /** Connects now instead of after the reconnect delay; nothing while there is a link. */
  retryNow = () => {
    if (!this.link) {
      this.attempt = 0;
      this.connect();
    }
  };

  private onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    this.retryNow();
    void this.checkAlive();
  };
}

export const socket = new DeckSocket('');
