import { createStore, useStore } from 'zustand';
import { get as idbGet, set as idbSet } from 'idb-keyval';
import { Config, type ClientMessage, type ServerMessage } from '@controllerdeck/protocol';

export interface ConfigState {
  /** The config on the PC (or the cached copy while `stale`). */
  config: Config | null;
  /** True until the daemon has sent a config on this connection (offline: cached copy). */
  stale: boolean;
  /** Edit-mode working copy; null when not editing. */
  draft: Config | null;
  /** The config changed on the PC while a draft was open. Shows the "reload?" banner. */
  changedElsewhere: boolean;
  /** `expectedRev` of the put in flight. */
  savingRev: number | null;
  /** Last validation error from the daemon for a put. */
  saveError: string | null;
  /** How the last `replace` (import, restore) went; null while none or in flight. */
  replaceResult: { ok: true } | { ok: false; error: string } | null;

  edit(): void;
  /**
   * Saves a small change made outside edit mode (reordering tiles on the deck): shown at
   * once, put to the PC, and rolled back if the PC refuses it. False when it can't be sent.
   * Never used for navigation: which profile / page a device shows is local (state/nav).
   */
  quickSave(next: Config): boolean;
  /**
   * Replaces the whole config on the PC (import a file, restore a history version), outside
   * edit mode. Not optimistic: the PC's broadcast shows it. The outcome lands in
   * `replaceResult`. False when it can't be sent.
   */
  replace(next: Config): boolean;
  setDraft(next: Config): void;
  save(): boolean;
  discard(): void;
  /** Banner action: drop the draft and show what is on the PC. */
  reload(): void;
  /** Feed every server message in. */
  receive(msg: ServerMessage): void;
  /** Seed from the offline cache (ignored once a live config arrived). */
  hydrate(cached: Config): void;
  /** The connection dropped: what we show is now the cached copy. */
  disconnected(): void;
}

export interface ConfigDeps {
  send(msg: ClientMessage): boolean;
  /** Persists the latest config for offline rendering. */
  cache?(config: Config): void;
}

export function createConfigStore(deps: ConfigDeps) {
  return createStore<ConfigState>()((set, get) => {
    /** The PC's config before an optimistic quickSave, to roll back to. */
    let beforeQuick: Config | null = null;
    /** A `replace` is in flight: its reply goes to `replaceResult`, not `saveError`. */
    let replacing = false;
    const replaced = (r: NonNullable<ConfigState['replaceResult']>) => {
      replacing = false;
      set({ replaceResult: r, savingRev: null });
    };
    const live = (config: Config) => {
      deps.cache?.(config);
      const { draft, savingRev } = get();
      const ours = savingRev !== null && config.rev === savingRev + 1;
      if (!draft || ours) {
        set({ config, stale: false });
      } else if (config.rev !== get().config?.rev) {
        set({ config, stale: false, changedElsewhere: true });
      } else {
        set({ stale: false });
      }
    };

    return {
      config: null,
      stale: true,
      draft: null,
      changedElsewhere: false,
      savingRev: null,
      saveError: null,
      replaceResult: null,

      edit() {
        const { config, draft } = get();
        if (config && !draft) set({ draft: structuredClone(config), changedElsewhere: false });
      },
      quickSave(next) {
        const { config, draft, savingRev, stale } = get();
        if (!config || draft || savingRev !== null || stale) return false;
        if (!Config.safeParse(next).success) return false;
        if (!deps.send({ type: 'config.put', config: next, expectedRev: config.rev })) return false;
        beforeQuick = config;
        set({ config: next, savingRev: config.rev });
        return true;
      },
      replace(next) {
        const { config, draft, savingRev, stale } = get();
        if (!config || draft || savingRev !== null || stale) return false;
        if (!deps.send({ type: 'config.put', config: next, expectedRev: config.rev })) return false;
        replacing = true;
        set({ savingRev: config.rev, replaceResult: null });
        return true;
      },
      setDraft(next) {
        // An edit makes the last "not saved" message stale.
        if (get().draft) set({ draft: next, saveError: null });
      },
      save() {
        const { draft, savingRev } = get();
        if (!draft || savingRev !== null) return false;
        // Same schema the daemon applies, so an invalid layout never leaves the device.
        const checked = Config.safeParse(draft);
        if (!checked.success) {
          set({ saveError: checked.error.issues[0]?.message ?? 'Invalid config' });
          return false;
        }
        if (!deps.send({ type: 'config.put', config: draft, expectedRev: draft.rev })) {
          set({ saveError: 'not connected to the PC' });
          return false;
        }
        set({ savingRev: draft.rev, saveError: null });
        return true;
      },
      discard() {
        set({ draft: null, changedElsewhere: false, saveError: null });
      },
      reload() {
        set({ draft: null, changedElsewhere: false, saveError: null });
      },
      receive(msg) {
        switch (msg.type) {
          case 'config':
          case 'config.updated':
            live(msg.config);
            break;
          case 'config.ok':
            if (replacing) replaced({ ok: true });
            beforeQuick = null;
            set({ draft: null, savingRev: null, changedElsewhere: false });
            break;
          case 'config.conflict': {
            if (replacing) {
              replaced({ ok: false, error: 'The config changed meanwhile. Check and try again.' });
              live(msg.current);
              break;
            }
            const wasQuick = beforeQuick !== null;
            beforeQuick = null;
            set({ savingRev: null });
            if (wasQuick) {
              // The PC's current config replaces the refused reorder: cache it like any live one.
              deps.cache?.(msg.current);
              set({ config: msg.current });
            } else {
              live(msg.current);
              set({ changedElsewhere: true });
            }
            break;
          }
          case 'config.invalid':
            if (replacing) replaced({ ok: false, error: msg.error });
            else if (beforeQuick) {
              set({ config: beforeQuick, savingRev: null });
              beforeQuick = null;
            } else set({ savingRev: null, saveError: msg.error });
            break;
        }
      },
      hydrate(cached) {
        if (!get().config) set({ config: cached, stale: true });
      },
      disconnected() {
        if (replacing) replaced({ ok: false, error: 'Disconnected from the PC' });
        // Turning Bluetooth off over Bluetooth: this disconnect is the PC's answer (06/02).
        const { config } = get();
        const bluetoothOff =
          beforeQuick?.settings.bluetooth === true && config?.settings.bluetooth !== true;
        if (beforeQuick && !bluetoothOff) set({ config: beforeQuick });
        else if (beforeQuick && config) deps.cache?.(config);
        beforeQuick = null;
        set({ stale: true, savingRev: null });
      },
    };
  });
}

export type ConfigStoreApi = ReturnType<typeof createConfigStore>;

// ---------- The app's instance, wired to the socket and IndexedDB ----------

const CACHE_KEY = 'controllerdeck.config';

let store: ConfigStoreApi | null = null;

/** Creates the store once and connects it to the socket (call from App). */
export function initConfigSync(socket: {
  send(msg: ClientMessage): boolean;
  onMessage(fn: (m: ServerMessage) => void): () => void;
  onState(fn: (s: string) => void): () => void;
}): ConfigStoreApi {
  if (store) return store;
  const s = createConfigStore({
    send: (m) => socket.send(m),
    cache: (c) => void idbSet(CACHE_KEY, c).catch(() => {}),
  });
  store = s;
  void idbGet(CACHE_KEY)
    .then((cached) => {
      const parsed = Config.safeParse(cached);
      if (parsed.success) s.getState().hydrate(parsed.data);
    })
    .catch(() => {});
  socket.onMessage((m) => {
    // Authenticated: fetch the config. Everything after that arrives as config.updated.
    if (m.type === 'hello.ok') socket.send({ type: 'config.get' });
    s.getState().receive(m);
  });
  socket.onState((st) => {
    if (st !== 'open') s.getState().disconnected();
  });
  return s;
}

/** Edit mode is on while a draft is open; the deck must not invoke anything then. */
export function isEditing(): boolean {
  return store?.getState().draft != null;
}

export function useConfig<T>(selector: (s: ConfigState) => T): T {
  if (!store) throw new Error('initConfigSync() has not run');
  return useStore(store, selector);
}
