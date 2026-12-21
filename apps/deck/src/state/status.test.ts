import { describe, expect, it } from 'vitest';
import { createStatusSync } from './status';
import { fakeSocket, tick } from './status.fixture';

function setup() {
  const f = fakeSocket();
  const sync = createStatusSync(f.socket);
  return { ...f, sync, values: () => sync.values.getState().values };
}

describe('status subscriptions', () => {
  it('waits for hello.ok, then subscribes each key once however many tiles use it', async () => {
    const t = setup();
    const a = t.sync.acquire('sys.cpu');
    const b = t.sync.acquire('sys.cpu');
    await tick();
    expect(t.sent).toEqual([]); // not authenticated yet
    t.helloOk();
    await tick();
    expect(t.sent).toEqual([{ type: 'state.subscribe', keys: ['sys.cpu'] }]);

    a();
    a(); // releasing twice counts once
    await tick();
    expect(t.sent).toHaveLength(1);
    b();
    await tick();
    expect(t.sent[1]).toEqual({ type: 'state.unsubscribe', keys: ['sys.cpu'] });
  });

  it('batches a tick: hand-over between tiles sends nothing and keeps the value', async () => {
    const t = setup();
    t.helloOk();
    const a = t.sync.acquire('git:/home/u/repo');
    await tick();
    t.patch('git:/home/u/repo', { branch: 'main', ahead: 0, behind: 0, changed: 0 });
    a();
    const b = t.sync.acquire('git:/home/u/repo');
    await tick();
    expect(t.sent).toHaveLength(1);
    expect(t.values()['git:/home/u/repo']).toMatchObject({ branch: 'main' });
    b();
    await tick();
    expect(t.sent[1]).toEqual({ type: 'state.unsubscribe', keys: ['git:/home/u/repo'] });
    expect(t.values()).toEqual({});
  });

  it('keeps valid patches, ignores invalid ones and keys it did not ask for', async () => {
    const t = setup();
    t.helloOk();
    t.sync.acquire('sys.cpu');
    t.sync.acquire('media.nowPlaying');
    await tick();
    t.patch('sys.cpu', { percent: 23 });
    t.patch('sys.cpu', { percent: 'lots' });
    t.patch('sys.cpu', { percent: 230 });
    t.patch('sys.mem', { usedBytes: 1, totalBytes: 2 }); // not subscribed
    t.patch('media.nowPlaying', null);
    expect(t.values()).toEqual({ 'sys.cpu': { percent: 23 }, 'media.nowPlaying': null });
  });

  it('clears values on disconnect and re-subscribes every live key after reconnecting', async () => {
    const t = setup();
    t.helloOk();
    t.sync.acquire('sys.cpu');
    const mem = t.sync.acquire('sys.mem');
    await tick();
    t.patch('sys.cpu', { percent: 5 });
    t.drop();
    expect(t.values()).toEqual({});
    mem(); // let go while offline: nothing to send, and not re-subscribed later
    t.sync.acquire('volume');
    await tick();
    expect(t.sent).toHaveLength(1);
    t.reopen();
    await tick();
    expect(t.sent).toHaveLength(1); // still waiting for hello.ok
    t.helloOk();
    await tick();
    expect(t.sent[1]).toEqual({ type: 'state.subscribe', keys: ['sys.cpu', 'volume'] });
  });

  it('splits more than 32 keys over several messages', async () => {
    const t = setup();
    t.helloOk();
    for (let i = 0; i < 40; i++) t.sync.acquire(`git:/r/${i}`);
    await tick();
    expect(t.sent.map((m) => (m as { keys: string[] }).keys.length)).toEqual([32, 8]);
  });
});
