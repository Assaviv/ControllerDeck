// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ClientMessage, Config, ServerMessage } from '@controllerdeck/protocol';
import { loadSetup, openSetup, resumeSetup, saveSetup } from '../device/bluetoothSetup';
import type { SetupStep } from '../device/bluetoothSetup';
import { connectionStore } from '../net/connection';

vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));
const { initConfigSync } = await import('../state/config');
const { BluetoothSetup } = await import('./BluetoothSetup');

const config = (rev: number, bluetooth?: boolean): Config => ({
  version: 1,
  rev,
  activeProfileId: 'p',
  profiles: [
    { id: 'p', name: 'P', pages: [{ id: 'm', name: 'M', grid: { cols: 2, rows: 2 }, tiles: [] }] },
  ],
  contextRules: [],
  settings: bluetooth === undefined ? {} : { bluetooth },
});

const puts: ClientMessage[] = [];
let deliverConfig: (m: ServerMessage) => void = () => {};
initConfigSync({
  send: (m) => {
    puts.push(m);
    return true;
  },
  onMessage: (fn) => {
    deliverConfig = fn;
    return () => {};
  },
  onState: () => () => {},
});

const sent: ClientMessage[] = [];
const listeners = new Set<(m: ServerMessage) => void>();
const deliver = (m: ServerMessage) => act(() => listeners.forEach((fn) => fn(m)));
const link = {
  send: (m: ClientMessage) => {
    sent.push(m);
    return true;
  },
  onMessage: (fn: (m: ServerMessage) => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  setMode: vi.fn(),
  choose: vi.fn(async () => false),
};
const onClose = vi.fn();
const show = (ready = true) =>
  render(<BluetoothSetup link={link} ready={ready} onClose={onClose} />);
const at = (step: SetupStep) => {
  saveSetup({ step, open: true });
  return show();
};
const title = () => screen.getByRole('heading', { level: 3 }).textContent;
const tap = async (name: string | RegExp) =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name })));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sent.length = 0;
  vi.clearAllMocks();
  connectionStore.setState({ ...connectionStore.getInitialState(), active: 'usb' }, true);
  act(() => deliverConfig({ type: 'config', config: config(1) }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('step 1: allow it on the PC', () => {
  it('turns it on and goes on only when the PC is ready', async () => {
    openSetup();
    show();
    await tap('Allow Bluetooth connections');
    expect(puts.at(-1)).toMatchObject({ config: { settings: { bluetooth: true } } });
    act(() => {
      deliverConfig({ type: 'config.updated', config: config(2, true) });
      deliverConfig({ type: 'config.ok', rev: 2 });
    });
    const next = () => screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement;
    expect(next().disabled).toBe(true);
    await pass(2000);
    expect(sent).toEqual([{ type: 'health.get' }]);
    const health = { type: 'health', adb: null, ydotoold: true, shellExtension: true } as const;
    deliver({ ...health, bluetooth: 'adapter-off' });
    expect(screen.getByRole('status').textContent).toMatch(/turned off on the PC/);
    expect(next().disabled).toBe(true);
    deliver({ ...health, bluetooth: 'waiting' });
    await tap('Next');
    expect(title()).toBe('Pair the phone and the PC');
    expect(loadSetup()).toEqual({ step: 'pair', open: true });
  });

  it('asks for the cable while not connected', () => {
    openSetup();
    show(false);
    expect(screen.getByText('Plug in the cable to start.')).toBeTruthy();
  });
});

describe('after the app was closed', () => {
  it('continues at the next step when Chrome was restarted', () => {
    saveSetup({ step: 'restart', open: true });
    expect(resumeSetup()).toBe(true);
    expect(resumeSetup()).toBe(true); // React may ask twice
    show();
    expect(title()).toBe('Choose your PC');
  });

  it('any other step stays; closed with ✕ it waits in Settings; broken storage is no guide', () => {
    saveSetup({ step: 'pair', open: true });
    expect(resumeSetup()).toBe(true);
    show();
    expect(title()).toBe('Pair the phone and the PC');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(resumeSetup()).toBe(false);
    openSetup();
    expect(loadSetup()).toEqual({ step: 'pair', open: true });
    localStorage.setItem('controllerdeck.bluetoothSetup', '{"step":"gone"}');
    expect(resumeSetup()).toBe(false);
  });

  it('skips choosing when Chrome already knows the PC, also when it finds out later', async () => {
    at('choose');
    expect(title()).toBe('Choose your PC');
    act(() => connectionStore.setState({ granted: true }));
    expect(title()).toBe('Test the connection');
    await tap('Back');
    expect(title()).toBe('Restart Chrome');
  });
});

describe('choosing the PC', () => {
  it('cancelled or an empty list: stays, and says what to do', async () => {
    at('choose');
    await tap('Choose PC');
    expect(title()).toBe('Choose your PC');
    expect(screen.getByRole('alert').textContent).toMatch(/No compatible devices found/);
    await tap('Restart Chrome again');
    expect(title()).toBe('Restart Chrome');
  });

  it('Chrome refuses: says so. Chosen: on to the test', async () => {
    at('choose');
    link.choose.mockRejectedValueOnce(new Error('no'));
    await tap('Choose PC');
    expect(screen.getByRole('alert').textContent).toMatch(/could not open/);
    link.choose.mockResolvedValueOnce(true);
    await tap('Choose PC');
    expect(title()).toBe('Test the connection');
  });
});

describe('the test', () => {
  const hello: ServerMessage = { type: 'hello.ok', deviceId: 'd' };

  it('passes on an answer over Bluetooth only, then gives the setting back', async () => {
    at('test');
    await tap('Test Bluetooth');
    expect(link.setMode.mock.calls).toEqual([['bluetooth']]);
    deliver(hello); // still from the cable
    expect(screen.queryByText('Bluetooth works.')).toBeNull();
    connectionStore.setState({ active: 'bluetooth' });
    deliver(hello);
    expect(screen.getByText('Bluetooth works.')).toBeTruthy();
    expect(link.setMode.mock.calls).toEqual([['bluetooth'], ['auto']]);
    expect(loadSetup()).toBeNull();
    await tap('Done');
    expect(loadSetup()).toBeNull();
  });

  it('fails after 25 s: gives the setting back and offers a way on', async () => {
    at('test');
    await tap('Test Bluetooth');
    await pass(24_000);
    expect(link.setMode).toHaveBeenCalledTimes(1);
    await pass(1000);
    expect(link.setMode).toHaveBeenLastCalledWith('auto');
    expect(screen.getByRole('alert').textContent).toMatch(/No answer over Bluetooth/);
    await tap('Pair again');
    expect(title()).toBe('Pair the phone and the PC');
  });

  it('closed midway: gives the setting back; killed midway: it was never saved', async () => {
    const { unmount } = at('test');
    await tap('Test Bluetooth');
    expect(localStorage.getItem('controllerdeck.settings')).toBeNull();
    unmount();
    expect(link.setMode).toHaveBeenLastCalledWith('auto');
    await pass(30_000);
    expect(link.setMode).toHaveBeenCalledTimes(2);
  });

  it('already on Bluetooth: that is the proof', async () => {
    connectionStore.setState({ active: 'bluetooth' });
    at('test');
    await tap('Test Bluetooth');
    expect(screen.getByText('Bluetooth works.')).toBeTruthy();
    expect(link.setMode).not.toHaveBeenCalled();
  });
});
