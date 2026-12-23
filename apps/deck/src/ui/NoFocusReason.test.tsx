// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CatalogEntry, ServerMessage } from '@controllerdeck/protocol';
import fixture from '../builder/fixtures/catalog.json';

vi.mock('../net/socket', () => ({ socket: {} }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));
const { catalogStore, initCatalogSync } = await import('../state/catalog');
const { NoFocusReason } = await import('./NoFocusReason');

initCatalogSync({ send: () => true, onMessage: () => () => {} });
afterEach(cleanup);

it.each([
  [undefined, 'GNOME extension not available'],
  ['GNOME extension not active', 'GNOME extension not available'],
  ['KWin is not running', 'KWin is not running'],
  ['The PC is locked', 'The PC is locked'],
])('%s → %s', (unavailable, text) => {
  const connectors = (fixture as CatalogEntry[]).map((e) => ({ ...e, unavailable }));
  const m: ServerMessage = { type: 'catalog', connectors, tileTypes: [] };
  catalogStore().getState().receive(m);
  expect(render(<NoFocusReason />).container.textContent).toBe(text);
});
