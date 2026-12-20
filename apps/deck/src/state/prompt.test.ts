import { describe, expect, it, vi } from 'vitest';
import type { ClientMessage } from '@controllerdeck/protocol';
import { createPromptStore, isNeutral } from './prompt';

const req = (promptId: string) =>
  ({ type: 'prompt.request', promptId, title: 'Search Google' }) as const;

describe('prompt store', () => {
  it('shows a prompt and sends the answer, then closes', () => {
    const sent: ClientMessage[] = [];
    const s = createPromptStore({ send: (m) => (sent.push(m), true) });
    s.getState().receive(req('p1'));
    expect(s.getState().current?.promptId).toBe('p1');
    s.getState().answer('שלום');
    expect(sent).toEqual([{ type: 'prompt.response', promptId: 'p1', text: 'שלום' }]);
    expect(s.getState().current).toBeNull();
  });

  it('cancel sends null; a second answer sends nothing', () => {
    const send = vi.fn(() => true);
    const s = createPromptStore({ send });
    s.getState().receive(req('p1'));
    s.getState().answer(null);
    s.getState().answer('late');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: 'prompt.response', promptId: 'p1', text: null });
  });

  it('a newer prompt cancels the open one', () => {
    const send = vi.fn(() => true);
    const s = createPromptStore({ send });
    s.getState().receive(req('p1'));
    s.getState().receive(req('p2'));
    expect(send).toHaveBeenCalledWith({ type: 'prompt.response', promptId: 'p1', text: null });
    expect(s.getState().current?.promptId).toBe('p2');
  });

  it('clips text to 2000 chars and closes on disconnect', () => {
    const sent: ClientMessage[] = [];
    const s = createPromptStore({ send: (m) => (sent.push(m), true) });
    s.getState().receive(req('p1'));
    s.getState().answer('x'.repeat(3000));
    expect(sent[0]).toMatchObject({ text: 'x'.repeat(2000) });
    s.getState().receive(req('p2'));
    s.getState().disconnected();
    expect(s.getState().current).toBeNull();
  });

  it('isNeutral: only a cancelled result', () => {
    expect(isNeutral({ ok: false, error: 'cancelled' })).toBe(true);
    expect(isNeutral({ ok: false, error: 'failed' })).toBe(false);
    expect(isNeutral({ ok: true })).toBe(false);
  });
});
