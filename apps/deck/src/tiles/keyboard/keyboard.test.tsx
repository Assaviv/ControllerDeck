// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Page, Result, Tile } from '@controllerdeck/protocol';

const invoke = vi.fn<(c: string, p: Record<string, unknown>) => Promise<Result>>();
vi.mock('../../net/socket', () => ({
  socket: { invokeTile: vi.fn(), invoke, send: () => true, onMessage: () => () => {} },
}));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));
let editing = false;
vi.mock('../../state/config', () => ({ isEditing: () => editing }));

const { Grid } = await import('../../ui/Grid');
const { QUICK_KEYS } = await import('./KeyboardTile');
const { KeyboardEditor } = await import('./KeyboardEditor');

const ok: Result = { type: 'result', reqId: 'r', ok: true };
const kb = (props: Record<string, unknown> = {}): Tile => ({
  id: 'kb',
  type: 'keyboard',
  pos: { x: 0, y: 0, w: 3, h: 2 },
  props: { quickKeys: true, sendEnter: false, ...props },
});
const page = (tiles: Tile[]): Page => ({ id: 'p', name: 'p', grid: { cols: 3, rows: 3 }, tiles });
const show = (tile: Tile, disabled = false) =>
  render(<Grid page={page([tile])} enabled={new Set(['keyboard'])} disabled={disabled} />);
const field = () => screen.getByLabelText('Text to type on the PC') as HTMLInputElement;
const typeAndEnter = async (text: string) => {
  fireEvent.change(field(), { target: { value: text } });
  await act(async () => void fireEvent.submit(field().form!));
};

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(ok);
  editing = false;
});
afterEach(cleanup);

describe('Keyboard tile', () => {
  it('types the text on Enter through keys.type, then clears the field', async () => {
    show(kb());
    expect(field().getAttribute('enterkeyhint')).toBe('send');
    await typeAndEnter('hello world');
    expect(invoke.mock.calls).toEqual([['keys.type', { text: 'hello world' }]]);
    expect(field().value).toBe('');
    await typeAndEnter('');
    expect(invoke).toHaveBeenCalledTimes(1); // nothing to send
  });

  it('the Send button sends the text; it is off while the field is empty', async () => {
    show(kb());
    const send = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(field(), { target: { value: 'hi' } });
    await act(async () => void fireEvent.click(send));
    expect(invoke.mock.calls).toEqual([['keys.type', { text: 'hi' }]]);
    expect(field().value).toBe('');
  });

  it('presses Enter after the text when set to', async () => {
    show(kb({ sendEnter: true }));
    await typeAndEnter('ls');
    expect(invoke.mock.calls).toEqual([
      ['keys.type', { text: 'ls' }],
      ['keys.combo', { combo: 'Enter' }],
    ]);
  });

  it('keeps the text and shows the PC’s error when typing fails', async () => {
    invoke.mockResolvedValueOnce({ ...ok, ok: false, error: 'ydotoold not running' });
    show(kb());
    await typeAndEnter('secret');
    expect(field().value).toBe('secret');
    expect(screen.getByRole('alert').textContent).toBe('ydotoold not running');
  });

  it('quick keys press their combo; they can be hidden', async () => {
    const { unmount } = show(kb());
    expect(QUICK_KEYS.map((k) => k.combo)).toEqual([
      'Esc',
      'Tab',
      'Left',
      'Up',
      'Down',
      'Right',
      'Ctrl+C',
      'Backspace',
      'Enter',
    ]);
    for (const name of ['Escape', 'Ctrl+C', 'Backspace', 'Up arrow'])
      await act(async () => void fireEvent.click(screen.getByRole('button', { name })));
    expect(invoke.mock.calls.map((c) => c[1].combo)).toEqual(['Esc', 'Ctrl+C', 'Backspace', 'Up']);
    // Pressing one must not take focus from the text field (the phone keyboard stays up).
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    screen.getByRole('button', { name: 'Tab' }).dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    unmount();
    show(kb({ quickKeys: false }));
    expect(screen.queryByRole('button', { name: 'Escape' })).toBeNull();
  });

  it('does nothing in edit mode or offline', async () => {
    editing = true;
    const { unmount } = show(kb());
    await typeAndEnter('x');
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Tab' })));
    unmount();
    editing = false;
    show(kb(), true);
    expect(field().disabled).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('editor toggles quick keys and Enter-after', () => {
    const onChange = vi.fn();
    render(<KeyboardEditor tile={kb()} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Press Enter after the text' }));
    expect(onChange).toHaveBeenLastCalledWith({ props: { quickKeys: true, sendEnter: true } });
  });
});

describe('Keyboard tile: voice typing', () => {
  class FakeRecognition {
    static last: FakeRecognition | null = null;
    lang = '';
    interimResults = false;
    continuous = true;
    onresult: ((e: unknown) => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    onend: (() => void) | null = null;
    start = vi.fn(() => {
      FakeRecognition.last = this;
    });
    stop = vi.fn(() => this.onend?.());
    abort = vi.fn();
    say(...parts: string[]) {
      this.onresult?.({
        resultIndex: 0,
        results: parts.map((t) => ({ isFinal: true, 0: { transcript: t } })),
      });
    }
  }

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    FakeRecognition.last = null;
  });

  it('has no mic button when the browser has no speech recognition', () => {
    show(kb());
    expect(screen.queryByLabelText('Voice typing')).toBeNull();
  });

  it('fills the field with what was heard, after any text already there; Enter sends it', async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    show(kb());
    fireEvent.change(field(), { target: { value: 'git' } });
    fireEvent.click(screen.getByLabelText('Voice typing'));
    const rec = FakeRecognition.last!;
    expect(rec.interimResults).toBe(true);
    expect(rec.lang).toBe('en-US'); // whatever the phone's language is
    expect(screen.getByLabelText('Stop voice typing').getAttribute('aria-pressed')).toBe('true');
    act(() => rec.say('status ', 'please'));
    expect(field().value).toBe('git status please');
    expect(invoke).not.toHaveBeenCalled(); // nothing is sent until Enter
    fireEvent.click(screen.getByLabelText('Stop voice typing'));
    expect(rec.stop).toHaveBeenCalled();
    expect(screen.getByLabelText('Voice typing')).toBeTruthy();
    await act(async () => void fireEvent.submit(field().form!));
    expect(invoke.mock.calls).toEqual([['keys.type', { text: 'git status please' }]]);
  });

  it('sending while listening ends voice typing, so late words don’t refill the field', async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    show(kb());
    fireEvent.click(screen.getByLabelText('Voice typing'));
    const rec = FakeRecognition.last!;
    act(() => rec.say('hello'));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(rec.abort).toHaveBeenCalled();
    act(() => rec.say('hello there'));
    expect(field().value).toBe('');
    expect(screen.getByLabelText('Voice typing')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows why when the microphone is blocked', () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    show(kb());
    fireEvent.click(screen.getByLabelText('Voice typing'));
    act(() => FakeRecognition.last!.onerror?.({ error: 'not-allowed' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Microphone blocked/);
  });

  it('says so when speech was heard but not recognised', () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    show(kb());
    fireEvent.click(screen.getByLabelText('Voice typing'));
    act(() => FakeRecognition.last!.onend?.());
    expect(screen.getByRole('alert').textContent).toMatch(/catch that/);
    expect(screen.getByLabelText('Voice typing')).toBeTruthy();
  });
});
