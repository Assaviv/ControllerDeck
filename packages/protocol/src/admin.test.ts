import { describe, expect, it } from 'vitest';
import { ClientMessage, ServerMessage } from './index.js';

const config = {
  version: 1,
  rev: 2,
  activeProfileId: 'p',
  profiles: [
    { id: 'p', name: 'P', pages: [{ id: 'g', name: 'G', grid: { cols: 2, rows: 2 }, tiles: [] }] },
  ],
  contextRules: [],
  settings: {},
};

const device = {
  deviceId: 'd1',
  name: 'PC browser',
  createdAt: '2026-12-01T10:00:00.000Z',
  lastSeen: '2026-12-22T10:00:00.000Z',
  connected: true,
  current: false,
};

describe('management messages (03/07)', () => {
  it.each([
    { type: 'devices.list' },
    { type: 'devices.revoke', deviceId: 'd1' },
    { type: 'history.list' },
    { type: 'history.get', rev: 4 },
    { type: 'health.get' },
  ])('client accepts %o', (msg) => {
    expect(ClientMessage.safeParse(msg).success).toBe(true);
  });

  it.each([
    ['revoke without id', { type: 'devices.revoke' }],
    ['revoke empty id', { type: 'devices.revoke', deviceId: '' }],
    ['list with extra field', { type: 'devices.list', all: true }],
    ['negative rev', { type: 'history.get', rev: -1 }],
    ['path as rev', { type: 'history.get', rev: '../config' }],
    ['fractional rev', { type: 'history.get', rev: 1.5 }],
  ])('client rejects %s', (_name, msg) => {
    expect(ClientMessage.safeParse(msg).success).toBe(false);
  });

  it.each([
    { type: 'devices', devices: [device] },
    { type: 'devices', devices: [] },
    { type: 'history', entries: [{ rev: 3, savedAt: '2026-12-22T10:00:00.000Z' }] },
    { type: 'history.version', rev: 3, config },
    { type: 'health', adb: null, ydotoold: false, shellExtension: false },
    {
      type: 'health',
      adb: [{ serial: 'abc', state: 'device', model: 'Pixel_8', reverse: true }],
      ydotoold: true,
      shellExtension: true,
    },
    {
      type: 'health',
      adb: null,
      ydotoold: true,
      shellExtension: true,
      bluetooth: 'waiting',
    },
  ])('server accepts %o', (msg) => {
    expect(ServerMessage.safeParse(msg).success).toBe(true);
  });

  it('server rejects a device entry without connected, and a history.version with a bad config', () => {
    const noConnected: Partial<typeof device> = { ...device };
    delete noConnected.connected;
    expect(ServerMessage.safeParse({ type: 'devices', devices: [noConnected] }).success).toBe(
      false,
    );
    expect(
      ServerMessage.safeParse({
        type: 'history.version',
        rev: 3,
        config: { ...config, profiles: [] },
      }).success,
    ).toBe(false);
  });
});
