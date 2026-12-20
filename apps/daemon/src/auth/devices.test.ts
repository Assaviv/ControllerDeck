import * as crypto from 'node:crypto';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('node:crypto', async (importOriginal) => {
  const orig = await importOriginal<typeof import('node:crypto')>();
  return { ...orig, timingSafeEqual: vi.fn(orig.timingSafeEqual) };
});

const { DeviceStore } = await import('./devices.js');

async function tmpFile() {
  return join(await mkdtemp(join(tmpdir(), 'cd-dev-')), 'devices.json');
}

describe('DeviceStore', () => {
  it('stores only the sha256 of the token, in a 0600 file', async () => {
    const file = await tmpFile();
    const store = await DeviceStore.open(file);
    const { deviceId, token } = await store.add('Pixel');
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);

    const raw = await readFile(file, 'utf8');
    expect(raw).not.toContain(token);
    const expectedHash = crypto.createHash('sha256').update(token).digest('hex');
    expect(JSON.parse(raw).devices[0]).toMatchObject({
      deviceId,
      name: 'Pixel',
      tokenHash: expectedHash,
    });
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it('verifies with timingSafeEqual and survives a reload', async () => {
    const file = await tmpFile();
    const store = await DeviceStore.open(file);
    const { deviceId, token } = await store.add('Pixel');
    vi.mocked(crypto.timingSafeEqual).mockClear();
    expect(store.verify(token)).toBe(deviceId);
    expect(crypto.timingSafeEqual).toHaveBeenCalled();
    expect(store.verify(token + 'x')).toBeNull();
    expect(store.verify('')).toBeNull();

    const reloaded = await DeviceStore.open(file);
    expect(reloaded.verify(token)).toBe(deviceId);
  });

  it('revokes a device', async () => {
    const store = await DeviceStore.open(await tmpFile());
    const { deviceId, token } = await store.add('Pixel');
    expect(await store.revoke(deviceId)).toBe(true);
    expect(store.verify(token)).toBeNull();
    expect(await store.revoke(deviceId)).toBe(false);
    expect(store.list()).toEqual([]);
  });
});
