// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ServerMessage } from '@controllerdeck/protocol';

const listeners = new Set<(m: ServerMessage) => void>();
vi.mock('../net/socket', () => ({
  socket: {
    state: 'open',
    send: () => true,
    onOpen: () => () => {},
    onState: () => () => {},
    onMessage: (fn: (m: ServerMessage) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  },
}));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {}, del: () => {} }));

const { useAuth } = await import('../net/auth');
const { PairingScreen } = await import('./PairingScreen');

const Pairing = () => <PairingScreen {...useAuth()} connected />;
const deliver = (m: ServerMessage) => act(() => listeners.forEach((fn) => fn(m)));

afterEach(cleanup);

describe('where the code is (07/04)', () => {
  it('names the terminal only when the PC says so', async () => {
    await act(async () => void render(<Pairing />));
    const notification = /will appear as a notification/;
    expect(screen.getByText(notification)).toBeTruthy();
    fireEvent.click(screen.getByText('Show code on PC'));
    expect(screen.getByText(notification)).toBeTruthy();
    deliver({ type: 'code.shown', where: 'terminal' });
    expect(screen.getByText(/in the terminal where ControllerDeck runs/)).toBeTruthy();
    expect(screen.queryByText(notification)).toBeNull();
    // Another try can end in a notification.
    fireEvent.click(screen.getByText('Send a new code'));
    expect(screen.getByText(notification)).toBeTruthy();
    deliver({ type: 'error', code: 'notify_failed' });
    expect(screen.getByText(/Install a notification service/)).toBeTruthy();
    expect(screen.queryByText('Pair')).toBeNull();
  });
});
