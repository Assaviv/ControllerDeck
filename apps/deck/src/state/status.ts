import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';
import { createStore, useStore, type StoreApi } from 'zustand';
import {
  stateValueSchema,
  type ClientMessage,
  type ServerMessage,
  type StateKey,
} from '@controllerdeck/protocol';

// Live PC state for status tiles (05/02). Tiles ask for a key through `useStateKey`; this
// store counts the tiles per key and keeps the daemon's subscriptions in step: subscribe when
// the first tile needs a key, unsubscribe when the last one lets go. The daemon runs a
// provider (a `playerctl`, a `git status` loop) only while someone is subscribed, so only
// tiles actually on screen take part: off-screen pages and a hidden app subscribe to nothing.

/** The daemon accepts at most this many keys per message. */
const MAX_KEYS = 32;

export interface StatusValues {
  /** Latest valid value per subscribed key. Missing = no data yet (or the PC is gone). */
  values: Readonly<Record<string, unknown>>;
  /** The PC's clock minus this phone's, in ms (0 until a message told us). */
  clockOffset: number;
}

export interface StatusSocket {
  send(msg: ClientMessage): boolean;
  onMessage(fn: (m: ServerMessage) => void): () => void;
  onState(fn: (s: string) => void): () => void;
}

const chunks = (keys: string[]) => {
  const out: string[][] = [];
  for (let i = 0; i < keys.length; i += MAX_KEYS) out.push(keys.slice(i, i + MAX_KEYS));
  return out;
};

export function createStatusSync(socket: StatusSocket) {
  const values = createStore<StatusValues>()(() => ({ values: {}, clockOffset: 0 }));
  /** Tiles using each key right now. */
  const counts = new Map<string, number>();
  /** Keys the daemon has from us on this connection. */
  const sent = new Set<string>();
  /** `hello.ok` seen on this connection: the daemon takes subscriptions now. */
  let ready = false;
  let scheduled = false;
  /** `clockOffset` was measured on this connection. */
  let clockKnown = false;

  /**
   * A message is always read later than it was sent, so each one gives an offset that is too
   * low by its delay. The highest of a connection is the closest to the truth.
   */
  const readClock = (at: number) => {
    const offset = at - Date.now();
    if (clockKnown && offset <= values.getState().clockOffset) return;
    clockKnown = true;
    values.setState({ clockOffset: offset });
  };

  const setValues = (fn: (v: Record<string, unknown>) => Record<string, unknown>) =>
    values.setState((s) => ({ values: fn({ ...s.values }) }));

  /**
   * Sends the difference between what tiles need and what the daemon has. Runs once per
   * tick, so a page change that drops a key on one page and takes it on the next (or React
   * strict mode's effect replay) sends nothing at all.
   */
  const flush = () => {
    scheduled = false;
    if (!ready) return;
    const sub = [...counts.keys()].filter((k) => !sent.has(k));
    const unsub = [...sent].filter((k) => !counts.has(k));
    for (const keys of chunks(unsub)) {
      if (!socket.send({ type: 'state.unsubscribe', keys })) return;
      keys.forEach((k) => sent.delete(k));
      // Dropped only now, not on release: a key handed from one tile to another keeps its
      // value, which matters because the daemon never re-sends an unchanged one.
      setValues((v) => {
        keys.forEach((k) => delete v[k]);
        return v;
      });
    }
    for (const keys of chunks(sub)) {
      if (!socket.send({ type: 'state.subscribe', keys })) return;
      keys.forEach((k) => sent.add(k));
    }
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(flush);
  };

  socket.onMessage((m) => {
    if (m.type === 'hello.ok') {
      // A new connection has no subscriptions: send every live key again.
      ready = true;
      clockKnown = false;
      sent.clear();
      schedule();
    } else if (m.type === 'state.patch' && sent.has(m.key)) {
      if (m.at !== undefined) readClock(m.at);
      const r = stateValueSchema(m.key).safeParse(m.value);
      if (r.success) setValues((v) => ({ ...v, [m.key]: r.data }));
    }
  });
  socket.onState((st) => {
    if (st === 'open') return;
    // Gone: forget subscriptions and values, so tiles say "no data" instead of old numbers.
    ready = false;
    sent.clear();
    values.setState({ values: {} });
  });

  /** One tile starts using `key`; call the returned function when it stops (idempotent). */
  const acquire = (key: StateKey) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    schedule();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const n = (counts.get(key) ?? 1) - 1;
      if (n > 0) counts.set(key, n);
      else counts.delete(key);
      schedule();
    };
  };

  return { values, acquire };
}

export type StatusSync = ReturnType<typeof createStatusSync>;

let sync: StatusSync | null = null;

/** Creates the store once and connects it to the socket (call from App, or a test). */
export function initStatusSync(socket: StatusSocket): StatusSync {
  sync ??= createStatusSync(socket);
  return sync;
}

/**
 * The deck page this subtree is on is the one on screen. PageDeck renders every page side
 * by side (for the swipe) and sets this false on the off-screen ones. Defaults to true, so
 * a Grid outside a PageDeck counts as shown.
 */
export const PageVisible = createContext(true);

const onVisibility = (fn: () => void) => {
  document.addEventListener('visibilitychange', fn);
  return () => document.removeEventListener('visibilitychange', fn);
};
/** The app is in front (not a background tab, not behind another app). */
export function useDocumentVisible(): boolean {
  return useSyncExternalStore(
    onVisibility,
    () => document.visibilityState !== 'hidden',
    () => true,
  );
}

const NO_STORE: StoreApi<StatusValues> = createStore<StatusValues>()(() => ({
  values: {},
  clockOffset: 0,
}));

/**
 * The latest value of `key` (undefined = no data), subscribing while this tile is on screen.
 * `null` asks for nothing (deck-local sources). Before `initStatusSync` (tests that don't
 * care) it subscribes nothing and returns undefined.
 */
export function useStateKey(key: StateKey | null): unknown {
  const pageVisible = useContext(PageVisible);
  const appVisible = useDocumentVisible();
  const live = key !== null && pageVisible && appVisible;
  const s = sync;
  useEffect(() => (live && s && key ? s.acquire(key) : undefined), [live, s, key]);
  return useStore(s?.values ?? NO_STORE, (st) => (live && key ? st.values[key] : undefined));
}

/** The PC's time now, for a single look (09/04). */
export const pcNow = () => Date.now() + (sync?.values.getState().clockOffset ?? 0);

const everySecond = (fn: () => void) => {
  const timer = setInterval(fn, 1000);
  return () => clearInterval(timer);
};
const never = () => () => {};
const second = () => Math.floor(Date.now() / 1000);

/**
 * A text made from the PC's time. It is looked at every second while on screen, but only
 * rendered when it changes: "3 min" once a minute (09/06). `fixed`: a preview's own time.
 */
export function usePcText(make: (now: number) => string, fixed?: number): string {
  const pageVisible = useContext(PageVisible);
  const appVisible = useDocumentVisible();
  const live = fixed === undefined && pageVisible && appVisible;
  const offset = useStore(sync?.values ?? NO_STORE, (st) => st.clockOffset);
  return useSyncExternalStore(live ? everySecond : never, () =>
    make(fixed ?? second() * 1000 + offset),
  );
}

/**
 * The PC's time now, moving on once a second while on screen (for running times). `fixed`:
 * a preview's own time, which stands still.
 */
export function usePcNow(fixed?: number): number {
  const pageVisible = useContext(PageVisible);
  const appVisible = useDocumentVisible();
  const live = fixed === undefined && pageVisible && appVisible;
  const now = useSyncExternalStore(live ? everySecond : never, second);
  const offset = useStore(sync?.values ?? NO_STORE, (st) => st.clockOffset);
  return fixed ?? now * 1000 + offset;
}
