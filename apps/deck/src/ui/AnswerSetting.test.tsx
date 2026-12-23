// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ServerMessage } from '@controllerdeck/protocol';
import { fakeSocket } from '../state/status.fixture';

vi.mock('../net/socket', () => ({ socket: {} }));
const { AnswerSetting } = await import('./AnswerSetting');

const device = (claudeAnswers?: true) => ({
  type: 'devices',
  devices: [
    { deviceId: 'other', name: 'B', current: false, claudeAnswers: true },
    { deviceId: 'me', name: 'A', current: true, claudeAnswers },
  ],
});

describe('Settings: answer Claude from this phone (09/05)', () => {
  afterEach(cleanup);
  const setup = (on?: true) => {
    const f = fakeSocket();
    render(<AnswerSetting link={f.socket} />);
    act(() => f.deliver(device(on) as ServerMessage));
    f.sent.length = 0;
    return f;
  };
  const box = () => screen.getByRole<HTMLInputElement>('checkbox');

  it('is off, and needs the code from the PC', () => {
    const f = setup();
    expect(box().checked).toBe(false);
    fireEvent.click(box());
    // Only explained: still off, and nothing is sent.
    expect(box().checked).toBe(false);
    expect(f.sent).toEqual([]);
    expect(document.body.textContent).toContain('run commands and change files');
    fireEvent.click(screen.getByRole('button', { name: 'Show a code on the PC' }));
    expect(f.sent).toEqual([{ type: 'claude.answers.request' }]);
    const input = screen.getByLabelText('Code shown on the PC');
    fireEvent.change(input, { target: { value: '12 34x56' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(f.sent.at(-1)).toEqual({ type: 'claude.answers.confirm', code: '123456' });
    act(() => f.deliver({ type: 'error', code: 'answers_wrong_code', message: '4 attempts left' }));
    expect(screen.getByRole('alert').textContent).toBe('Wrong code. 4 attempts left');
    act(() => f.deliver(device(true) as ServerMessage));
    expect(box().checked).toBe(true);
    expect(screen.queryByLabelText('Code shown on the PC')).toBeNull();
  });

  it('says that the code is in the terminal, only when the PC says so', () => {
    const f = setup();
    const terminal = 'The code is in the terminal where ControllerDeck runs.';
    fireEvent.click(box());
    fireEvent.click(screen.getByRole('button', { name: 'Show a code on the PC' }));
    expect(screen.queryByText(terminal)).toBeNull();
    act(() => f.deliver({ type: 'code.shown', where: 'terminal' }));
    expect(screen.getByText(terminal)).toBeTruthy();
    act(() => f.deliver({ type: 'error', code: 'answers_notify_failed' }));
    expect(screen.queryByText(terminal)).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Install a notification service');
    expect(screen.getByRole('button', { name: 'Show a code on the PC' })).toBeTruthy();
  });

  it('is turned off without a code', () => {
    const f = setup(true);
    fireEvent.click(box());
    expect(f.sent).toEqual([{ type: 'claude.answers.off', deviceId: 'me' }]);
    act(() => f.deliver(device() as ServerMessage));
    expect(box().checked).toBe(false);
  });
});
