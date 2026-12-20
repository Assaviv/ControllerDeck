// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Config, ServerMessage } from '@controllerdeck/protocol';

const invokeTile = vi.fn().mockResolvedValue({ ok: true });
vi.mock('../net/socket', () => ({ socket: { invokeTile } }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initConfigSync } = await import('../state/config');
const { Grid } = await import('./Grid');

const config: Config = {
  version: 1,
  rev: 1,
  activeProfileId: 'p',
  profiles: [
    {
      id: 'p',
      name: 'P',
      pages: [
        {
          id: 'main',
          name: 'Main',
          grid: { cols: 2, rows: 2 },
          tiles: [
            {
              id: 't',
              type: 'button',
              pos: { x: 0, y: 0, w: 1, h: 1 },
              label: 'Go',
              props: {},
              action: { connector: 'web.open', params: {} },
            },
          ],
        },
      ],
    },
  ],
  contextRules: [],
  settings: {},
};

let deliver: (m: ServerMessage) => void = () => {};
const store = initConfigSync({
  send: () => true,
  onMessage: (fn) => {
    deliver = fn;
    return () => {};
  },
  onState: () => () => {},
});

afterEach(cleanup);

describe('Grid while editing', () => {
  it('does not invoke while a draft is open, and invokes again after discard', async () => {
    act(() => deliver({ type: 'config', config }));
    store.getState().edit();
    render(<Grid page={config.profiles[0]!.pages[0]!} />);
    fireEvent.click(screen.getByRole('button', { name: /Go/ }));
    expect(invokeTile).not.toHaveBeenCalled();

    store.getState().discard();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Go/ }));
    });
    expect(invokeTile).toHaveBeenCalledWith('t');
  });
});
