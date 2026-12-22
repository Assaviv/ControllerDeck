import { createStore, useStore } from 'zustand';
import {
  unavailableReason,
  type CatalogEntry,
  type ClientMessage,
  type OptionItem,
  type ServerMessage,
  type TileAction,
  type TileTypeInfo,
} from '@controllerdeck/protocol';

// The connector catalog the daemon sends after `hello.ok`, plus `catalog.options` requests
// (app list, scripts, players, folder browser) for the builder's pickers.

export type OptionsResult = { items: OptionItem[]; error?: string };

export interface CatalogState {
  /** Null until the daemon has sent the catalog on this connection. */
  connectors: CatalogEntry[] | null;
  /** The tile add-on types the PC accepts (null until the catalog arrives). */
  tileTypes: TileTypeInfo[] | null;
  byId(id: string): CatalogEntry | undefined;
  /** Asks the daemon for a picker field's choices. Rejects on disconnect or timeout. */
  options(connector: string, field: string, path?: string): Promise<OptionsResult>;
  receive(msg: ServerMessage): void;
}

const OPTIONS_TIMEOUT_MS = 10_000;

export function createCatalogStore(deps: { send(msg: ClientMessage): boolean }) {
  const pending = new Map<
    string,
    {
      resolve: (r: OptionsResult) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  return createStore<CatalogState>()((set, get) => ({
    connectors: null,
    tileTypes: null,
    byId: (id) => get().connectors?.find((c) => c.id === id),
    options(connector, field, path) {
      const reqId = crypto.randomUUID();
      return new Promise<OptionsResult>((resolve, reject) => {
        const msg: ClientMessage = {
          type: 'catalog.options',
          reqId,
          connector,
          field,
          ...(path !== undefined ? { path } : {}),
        };
        if (!deps.send(msg)) return reject(new Error('Not connected to the PC'));
        const timer = setTimeout(() => {
          pending.delete(reqId);
          reject(new Error('The PC did not answer'));
        }, OPTIONS_TIMEOUT_MS);
        pending.set(reqId, { resolve, reject, timer });
      });
    },
    receive(msg) {
      if (msg.type === 'catalog') set({ connectors: msg.connectors, tileTypes: msg.tileTypes });
      else if (msg.type === 'catalog.options.result') {
        const p = pending.get(msg.reqId);
        if (!p) return;
        clearTimeout(p.timer);
        pending.delete(msg.reqId);
        p.resolve({ items: msg.items, ...(msg.error ? { error: msg.error } : {}) });
      }
    },
  }));
}

export type CatalogStoreApi = ReturnType<typeof createCatalogStore>;

let store: CatalogStoreApi | null = null;

/** Creates the store once and connects it to the socket (call from App, or a test). */
export function initCatalogSync(socket: {
  send(msg: ClientMessage): boolean;
  onMessage(fn: (m: ServerMessage) => void): () => void;
}): CatalogStoreApi {
  if (store) return store;
  const s = createCatalogStore({ send: (m) => socket.send(m) });
  store = s;
  socket.onMessage((m) => s.getState().receive(m));
  return s;
}

export function catalogStore(): CatalogStoreApi {
  if (!store) throw new Error('initCatalogSync() has not run');
  return store;
}

export function useCatalog<T>(selector: (s: CatalogState) => T): T {
  return useStore(catalogStore(), selector);
}

/** Why the PC can't run `action` now, as far as this phone knows. */
export const whyUnavailable = (action: TileAction | undefined, s = catalogStore().getState()) =>
  action && unavailableReason(action, (id) => s.byId(id)?.unavailable);

/** `whyUnavailable`, kept up to date: the PC sends the catalog again when a part comes or goes. */
export const useUnavailable = (action: TileAction | undefined): string | undefined =>
  useCatalog((s) => whyUnavailable(action, s));
