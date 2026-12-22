// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ClaudeAskMessage, ClaudeRequest, ServerMessage } from '@controllerdeck/protocol';
import { fakeSocket, tick } from '../state/status.fixture';

vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initStatusSync } = await import('../state/status');
const { initClaudeAskSync } = await import('../state/claudeAsk');
const { ClaudePopup } = await import('./ClaudePopup');
const { claudePopupStore } = await import('../state/claudePopup');

const status = fakeSocket();
initStatusSync(status.socket);
status.helloOk();
const fake = fakeSocket();
initClaudeAskSync(fake.socket);
fake.helloOk();

const bash = (command: string): ClaudeRequest => ({
  kind: 'permission',
  tool: 'Bash',
  fields: [{ name: 'Command', text: command }],
  cut: false,
});
const ask = (request: ClaudeRequest, extra: Partial<ClaudeAskMessage['ask']> = {}) => ({
  askId: 'a1',
  request,
  ...extra,
});
const deliver = (m: Partial<ClaudeAskMessage>) =>
  act(() => fake.deliver({ type: 'claude.ask', sessionId: 's1', total: 1, ...m } as ServerMessage));
const session = (state = 'needs-input') => ({
  sessionId: 's1',
  state,
  project: 'Deck',
  message: 'Claude needs your permission to use Bash',
  at: 1,
});

/** The sheet, opened for a session. */
async function open(forQuestion = false) {
  render(<ClaudePopup />);
  act(() => claudePopupStore.getState().open('s1', forQuestion));
  await act(tick);
  act(() => status.patch('claude', { sessions: [session()] }));
}
const text = () => screen.getByTestId('claude-request').parentElement!.textContent;

beforeEach(() => {
  fake.sent.length = 0;
});
afterEach(() => {
  act(() => claudePopupStore.getState().close());
  cleanup();
});

describe('the complete request in the sheet (09/05)', () => {
  it('asks for it only while the sheet shows the session', async () => {
    render(<ClaudePopup />);
    expect(fake.sent).toEqual([]);
    act(() => claudePopupStore.getState().open('s1'));
    expect(fake.sent).toEqual([{ type: 'claude.watch', sessionId: 's1' }]);
    act(() => claudePopupStore.getState().close());
    expect(fake.sent.at(-1)).toEqual({ type: 'claude.watch', sessionId: null });
  });

  it('forgets it when the sheet closes or the PC is gone, and asks again after that', async () => {
    await open();
    deliver({ ask: ask(bash('secret')) });
    act(() => fake.drop());
    expect(screen.queryByTestId('claude-request')).toBeNull();
    fake.sent.length = 0;
    act(() => {
      fake.reopen();
      fake.helloOk();
    });
    expect(fake.sent).toEqual([{ type: 'claude.watch', sessionId: 's1' }]);
    deliver({ ask: ask(bash('secret')) });
    act(() => claudePopupStore.getState().close());
    act(() => claudePopupStore.getState().open('s1'));
    expect(screen.queryByTestId('claude-request')).toBeNull();
  });

  it('shows all of a long command, and who asks', async () => {
    await open();
    const long = 'x'.repeat(3990) + ' && rm y';
    deliver({ ask: ask(bash(long), { agent: 'Explore' }), total: 3 });
    expect(text()).toContain(long);
    expect(text()).toContain('Subagent Explore');
    expect(text()).toContain('1 of 3');
    expect(text()).toContain('Answer on the PC');
  });

  it('shows hidden characters and line breaks', async () => {
    await open();
    deliver({ ask: ask(bash('ls\nrm \u202Etxt.exe')) });
    expect(text()).toContain('ls↵\nrm U+202Etxt.exe');
  });

  it('says when it is cut', async () => {
    await open();
    deliver({ ask: ask({ ...bash('x'), cut: true }) });
    expect(text()).toContain('Cut: this is only the start');
  });

  it('shows a file change and a question', async () => {
    await open();
    deliver({
      ask: ask({
        kind: 'permission',
        tool: 'Edit',
        fields: [
          { name: 'File', text: '/x/a.ts' },
          { name: 'Old text', text: '' },
          { name: 'New text', text: 'const a = 1;' },
        ],
        cut: false,
      }),
    });
    expect(text()).toMatch(/File\/x\/a\.tsOld textemptyNew textconst a = 1;/);
    deliver({
      ask: ask({
        kind: 'question',
        questions: [
          { question: 'Tea?', multiSelect: true, options: [{ label: 'Yes', description: 'Hot' }] },
        ],
        cut: false,
      }),
    });
    expect(text()).toContain('Tea?Several can be pickedYes — Hot');
  });

  it('says that it was answered on the PC', async () => {
    await open();
    deliver({ ask: ask(bash('ls')) });
    deliver({ total: 0, ended: 'pc' });
    expect(screen.getByRole('status').textContent).toBe('Answered on the PC');
    expect(screen.queryByTestId('claude-request')).toBeNull();
    // With the next one on screen, it can't be read as the answer to that.
    deliver({ ask: ask(bash('ls -a'), { askId: 'a2' }), ended: 'pc' });
    expect(screen.getByRole('status').textContent).toBe('The last request was answered on the PC');
  });

  // Newer Chromes return a promise from scrollIntoView; React then took the whole deck down.
  it('closes with several sessions', async () => {
    const scroll = vi
      .spyOn(Element.prototype, 'scrollIntoView')
      .mockReturnValue(Promise.resolve() as unknown as void);
    await open();
    act(() =>
      status.patch('claude', { sessions: [session(), { ...session(), sessionId: 's2' }] }),
    );
    expect(scroll).toHaveBeenCalled();
    act(() => claudePopupStore.getState().close());
    expect(screen.queryByTestId('claude-popup')).toBeNull();
    scroll.mockRestore();
  });

  it('opened for a question, it stays while a request is open and closes after it', async () => {
    await open(true);
    deliver({ ask: ask(bash('ls')) });
    act(() => status.patch('claude', { sessions: [session('working')] }));
    expect(text()).toContain('ls');
    deliver({ total: 0, ended: 'pc' });
    expect(screen.queryByTestId('claude-popup')).toBeNull();
  });
});

describe('answering in the sheet (09/05)', () => {
  const button = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name });
  const answers = () => fake.sent.filter((m) => m.type === 'claude.answer');
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const hold = (ms: number) => {
    const b = button('Hold to allow once')!;
    fireEvent.pointerDown(b, { isPrimary: true, button: 0 });
    wait(ms);
    fireEvent.pointerUp(b);
  };
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => vi.useRealTimers());
  const can = (r: ClaudeRequest, extra = {}) => ({
    right: true as const,
    ask: ask(r, { answer: 'all', ...extra }),
  });

  it('without the right there are no buttons, and it says where to turn it on', async () => {
    await open();
    deliver({ ask: ask(bash('ls')) });
    expect(button('Deny')).toBeNull();
    expect(button('Hold to allow once')).toBeNull();
    expect(text()).toContain('in Settings');
  });

  it('with the right, but no hook that waits: on the PC', async () => {
    await open();
    deliver({ right: true, ask: ask(bash('ls')) });
    expect(button('Deny')).toBeNull();
    expect(text()).toContain('only be answered on the PC');
  });

  it('"Allow" has to be held for 0.7 s', async () => {
    await open();
    deliver(can(bash('ls')));
    wait(500);
    fireEvent.click(button('Hold to allow once')!);
    hold(690);
    wait(1000);
    expect(answers()).toEqual([]);
    hold(700);
    expect(answers()).toEqual([{ type: 'claude.answer', askId: 'a1', decision: 'allow' }]);
    // Once: the buttons are off until the PC says what became of it.
    expect(button('Deny')!.disabled).toBe(true);
  });

  it('the buttons wait 0.5 s after a request appears, and again after it changes', async () => {
    await open();
    deliver(can(bash('ls')));
    wait(490);
    expect(button('Deny')!.disabled).toBe(true);
    wait(10);
    expect(button('Deny')!.disabled).toBe(false);
    // The next one slides in under a finger that holds.
    fireEvent.pointerDown(button('Hold to allow once')!, { isPrimary: true, button: 0 });
    wait(600);
    deliver(can(bash('rm -rf ~'), { askId: 'a2' }));
    expect(button('Deny')!.disabled).toBe(true);
    wait(5000);
    expect(answers()).toEqual([]);
    fireEvent.click(button('Deny')!);
    expect(answers()).toEqual([{ type: 'claude.answer', askId: 'a2', decision: 'deny' }]);
  });

  it('the next request starts at its top', async () => {
    await open();
    deliver(can(bash('ls')));
    const scroller = screen.getByTestId('claude-popup').parentElement!;
    scroller.scrollTop = 300;
    deliver(can(bash('rm'), { askId: 'a2' }));
    expect(scroller.scrollTop).toBe(0);
  });

  it('cut: "Deny" only', async () => {
    await open();
    deliver(can({ ...bash('ls'), cut: true }, { answer: 'deny' }));
    expect(button('Hold to allow once')).toBeNull();
    expect(button('Deny')).not.toBeNull();
    expect(text()).toContain('Too long to allow from here');
  });

  it('a question: one label, or several where allowed, for every question', async () => {
    await open();
    const options = ['A', 'B', 'C'].map((label) => ({ label }));
    deliver(
      can({
        kind: 'question',
        questions: [
          { question: 'One?', multiSelect: false, options },
          { question: 'Many?', multiSelect: true, options },
        ],
        cut: false,
      }),
    );
    wait(500);
    const [a1, a2] = screen.getAllByRole('button', { name: 'A' });
    fireEvent.click(a1!);
    fireEvent.click(screen.getAllByRole('button', { name: 'B' })[0]!);
    expect(button('Send answer')!.disabled).toBe(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'C' })[1]!);
    fireEvent.click(a2!);
    fireEvent.click(button('Send answer')!);
    expect(answers()).toEqual([
      { type: 'claude.answer', askId: 'a1', labels: [['B'], ['A', 'C']] },
    ]);
  });

  it('says when the answer came too late', async () => {
    await open();
    deliver(can(bash('ls')));
    wait(500);
    fireEvent.click(button('Deny')!);
    act(() => fake.deliver({ type: 'error', code: 'ask_closed' }));
    expect(text()).toContain('No longer open here');
  });
});
