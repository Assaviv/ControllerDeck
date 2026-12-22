import { useRef, useState } from 'react';
import { Mic, SendHorizontal } from 'lucide-react';
import { KeyboardProps, type Tile } from '@controllerdeck/protocol';
import { socket } from '../../net/socket';
import * as haptics from '../../device/haptics';
import * as sound from '../../device/sound';
import { isEditing } from '../../state/config';
import { tileSurface } from '../../ui/colors';
import { TileIcon } from '../../ui/icons';
import type { TilePreviewProps, TileRenderProps } from '../define';
import { useDictation } from './dictation';

/** The tile's settings, or the defaults while they don't parse. */
export function keyboardProps(tile: Pick<Tile, 'props'>): KeyboardProps {
  const r = KeyboardProps.safeParse(tile.props);
  return r.success ? r.data : KeyboardProps.parse({});
}

/** Quick keys: what the button shows, and the `keys.combo` it presses. */
export const QUICK_KEYS: readonly { label: string; combo: string; name: string }[] = [
  { label: 'Esc', combo: 'Esc', name: 'Escape' },
  { label: 'Tab', combo: 'Tab', name: 'Tab' },
  { label: '←', combo: 'Left', name: 'Left arrow' },
  { label: '↑', combo: 'Up', name: 'Up arrow' },
  { label: '↓', combo: 'Down', name: 'Down arrow' },
  { label: '→', combo: 'Right', name: 'Right arrow' },
  { label: '^C', combo: 'Ctrl+C', name: 'Ctrl+C' },
  { label: '⌫', combo: 'Backspace', name: 'Backspace' },
  { label: '⏎', combo: 'Enter', name: 'Enter' },
];

/** Same cap as `keys.type`. */
const MAX_TEXT = 2000;

export function KeyboardPreview({ tile, compact }: TilePreviewProps) {
  return (
    <>
      <TileIcon name={tile.icon || 'keyboard'} className={compact ? 'h-8 w-8' : undefined} />
      <span className={`truncate px-1 font-semibold ${compact ? 'text-xs' : 'text-sm'}`}>
        {tile.label || 'Keyboard'}
      </span>
    </>
  );
}

type Flash = 'idle' | 'busy' | 'ok' | 'err';
const FLASH_CLS: Record<Flash, string> = {
  idle: '',
  busy: 'deck-flash-busy',
  ok: 'deck-flash-ok',
  err: 'deck-flash-err',
};

/**
 * A text field that types into the PC's focused window on Enter or Send (`keys.type`), plus quick
 * keys (`keys.combo`). Both go through ordinary connector invokes, so errors such as
 * "ydotoold not running" come back and show on the tile.
 */
export function KeyboardTile({ tile, host, disabled }: TileRenderProps) {
  // Destructured: the React compiler lint treats an object whose member feeds `ref` as a ref.
  const { attach, attributes, listeners, style, lifted } = host;
  const surface = tileSurface(tile);
  const { quickKeys, sendEnter } = keyboardProps(tile);
  const [text, setText] = useState('');
  const [flash, setFlash] = useState<Flash>('idle');
  const [error, setError] = useState<string | null>(null);
  /** The field's text when dictation started: heard words are appended to it. */
  const before = useRef('');
  const dictation = useDictation(
    (heard) => setText((before.current ? `${before.current} ${heard}` : heard).slice(0, MAX_TEXT)),
    (msg) => {
      haptics.error();
      setError(msg);
    },
  );

  const toggleDictation = () => {
    if (disabled || isEditing()) return;
    haptics.tap();
    if (dictation.listening) return dictation.stop();
    setError(null);
    before.current = text.trim();
    dictation.start();
  };

  const settle = (ok: boolean, err?: string) => {
    if (!ok) {
      haptics.error();
      sound.error();
    }
    setError(ok ? null : err || 'Failed');
    setFlash(ok ? 'ok' : 'err');
    window.setTimeout(() => setFlash('idle'), 600);
  };

  const run = async (connector: string, params: Record<string, unknown>) => {
    try {
      const r = await socket.invoke(connector, params);
      return { ok: r.ok, error: r.error };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };

  const sendText = async () => {
    if (disabled || isEditing() || !text || flash === 'busy') return;
    haptics.tap();
    sound.press();
    // Words heard after this would refill the field that is about to be cleared.
    dictation.cancel();
    setFlash('busy');
    const r = await run('keys.type', { text });
    if (r.ok) setText('');
    if (r.ok && sendEnter) {
      const enter = await run('keys.combo', { combo: 'Enter' });
      return settle(enter.ok, enter.error);
    }
    settle(r.ok, r.error);
  };

  const press = async (combo: string) => {
    if (disabled || isEditing()) return;
    haptics.tap();
    sound.press();
    const r = await run('keys.combo', { combo });
    if (!r.ok) settle(false, r.error);
  };

  return (
    <div
      ref={attach}
      style={{ ...style, ...surface.style }}
      data-color={surface.base}
      data-tile={tile.id}
      data-flash={flash}
      className={`flex min-h-0 min-w-0 flex-col gap-1.5 overflow-hidden rounded-3xl p-2 ${surface.text} ${FLASH_CLS[flash]} ${disabled ? 'opacity-40 saturate-50' : ''} ${lifted ? 'opacity-30' : ''}`}
    >
      <div
        {...attributes}
        {...listeners}
        aria-label={`${tile.label || 'Keyboard'} (long-press to move)`}
        style={{ touchAction: 'manipulation' }}
        className="flex min-w-0 shrink-0 items-center gap-1.5 px-1 text-xs font-semibold opacity-80"
      >
        <TileIcon name={tile.icon || 'keyboard'} className="h-4 w-4 shrink-0" />
        <span className="truncate" role={error ? 'alert' : undefined}>
          {error ?? (tile.label || 'Keyboard')}
        </span>
      </div>
      <form
        className="flex min-w-0 shrink-0 gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          void sendText();
        }}
      >
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={disabled}
          maxLength={MAX_TEXT}
          // The phone's keyboard shows "Send"; no autocorrect rewriting what reaches the PC.
          enterKeyHint="send"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="Type, then send"
          aria-label="Text to type on the PC"
          className="min-w-0 flex-1 rounded-xl bg-black/25 px-3 py-2 text-base text-white placeholder:text-white/50 outline-none focus:ring-2 focus:ring-white/60"
        />
        {dictation.supported && (
          <button
            type="button"
            aria-label={dictation.listening ? 'Stop voice typing' : 'Voice typing'}
            aria-pressed={dictation.listening}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleDictation}
            className={`flex w-11 shrink-0 items-center justify-center rounded-xl disabled:opacity-50 ${dictation.listening ? 'animate-pulse bg-red-500/80' : 'bg-black/25 active:bg-black/45'}`}
          >
            <Mic aria-hidden className="h-5 w-5" />
          </button>
        )}
        <button
          type="submit"
          aria-label="Send"
          disabled={disabled || !text}
          onMouseDown={(e) => e.preventDefault()}
          className="flex w-11 shrink-0 items-center justify-center rounded-xl bg-black/25 active:bg-black/45 disabled:opacity-50"
        >
          <SendHorizontal aria-hidden className="h-5 w-5" />
        </button>
      </form>
      {quickKeys && (
        // The keys stretch to fill the rest of the tile: rows grow taller, keys share each row.
        <div className="flex min-h-0 flex-1 flex-wrap content-stretch gap-1 overflow-hidden">
          {QUICK_KEYS.map((k) => (
            <button
              key={k.combo}
              type="button"
              aria-label={k.name}
              disabled={disabled}
              // Keep the text field focused, so the phone's keyboard stays open.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void press(k.combo)}
              className="min-h-9 min-w-12 flex-1 basis-12 rounded-lg bg-black/25 px-2 text-base font-semibold active:bg-black/45 disabled:opacity-50"
            >
              {k.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
