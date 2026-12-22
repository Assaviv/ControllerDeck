import { useState } from 'react';
import type { Tile } from '@controllerdeck/protocol';
import { socket } from '../net/socket';
import * as announce from '../device/announce';
import * as haptics from '../device/haptics';
import * as sound from '../device/sound';
import { soundFor } from '../device/soundFor';
import { isNeutral } from '../state/prompt';
import { isEditing } from '../state/config';
import { whyUnavailable } from '../state/catalog';
import { noticeStore } from '../state/notice';
import { outputStore } from '../state/output';
import { invokeTimeoutMs } from '../net/timeouts';
import type { PageTarget } from './define';

// What a tap on a tile with an action does, shared by every add-on that can run one
// (Button, Status), so they all give the same haptics, sounds, voice, flash and output handling.

export type Flash = 'idle' | 'busy' | 'ok' | 'err';

/** Feedback classes (index.css). The tile's own colour stays underneath in every state. */
const FLASH_CLS: Record<Flash, string> = {
  idle: '',
  busy: 'deck-flash-busy',
  ok: 'deck-flash-ok',
  err: 'deck-flash-err',
};

/**
 * `press` runs `tile.action` (a `flow.page` action switches page right here on the phone);
 * it does nothing without an action or in edit mode. `flash` / `flashCls` show the result.
 */
export function useTilePress(tile: Tile, onNavigate?: (target: PageTarget) => boolean) {
  const [flash, setFlash] = useState<Flash>('idle');

  const settle = (connector: string, ok: boolean) => {
    if (!ok) haptics.error();
    soundFor(connector, ok)?.();
    announce.result(tile, connector, ok);
    setFlash(ok ? 'ok' : 'err');
    window.setTimeout(() => setFlash('idle'), 600);
  };

  const press = async () => {
    if (isEditing() || !tile.action) return;
    const { connector, params } = tile.action;
    haptics.tap();
    sound.press();
    if (connector === 'flow.page') {
      return settle(connector, onNavigate?.(params as PageTarget) ?? false);
    }
    setFlash('busy');
    let ok: boolean;
    try {
      const r = await socket.invokeTile(tile.id, invokeTimeoutMs(tile.action));
      // A cancelled prompt: back to idle, no error vibration.
      if (isNeutral(r)) return setFlash('idle');
      ok = r.ok;
      if (r.ok && r.output) outputStore.getState().show(r.output, tile.label || 'Output');
      // Not what was wrong with any other press: only a dimmed button needs explaining.
      const why = !r.ok && whyUnavailable(tile.action);
      if (why) noticeStore.getState().show(r.error ?? why);
    } catch {
      ok = false;
    }
    settle(connector, ok);
  };

  return { flash, flashCls: FLASH_CLS[flash], press };
}
