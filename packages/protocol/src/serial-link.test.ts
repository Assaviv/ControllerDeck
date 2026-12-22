import { describe, expect, it } from 'vitest';
import { LINK_LOST, SerialLink } from './index.js';

/** Two ends joined by wires that hold bytes until `flow()`; `cut` splits every delivery. */
function pair(cut = Infinity) {
  let now = 0;
  const end = () => ({ wire: [] as Uint8Array[], got: [] as string[], closed: [] as unknown[] });
  const ends = [end(), end()] as const;
  const links = ends.map(
    (e) =>
      new SerialLink({
        write: (b) => void e.wire.push(b),
        onMessage: (t) => void e.got.push(t),
        onClose: (code, reason) => void e.closed.push([code, reason]),
        encode: (t) => new TextEncoder().encode(t),
        decode: (b) => new TextDecoder().decode(b),
        now: () => now,
      }),
  ) as [SerialLink, SerialLink];
  const onWire = (i: 0 | 1) => ends[i].wire.reduce((n, b) => n + b.length, 0);
  let most = 0;
  const flow = () => {
    while (ends[0].wire.length || ends[1].wire.length)
      for (const i of [0, 1] as const) {
        most = Math.max(most, onWire(i));
        const b = ends[i].wire.shift();
        if (!b) continue;
        for (let at = 0; at < b.length; at += cut)
          links[1 - i]!.receive(b.slice(at, Math.min(b.length, at + cut)));
      }
  };
  return {
    a: links[0],
    b: links[1],
    ea: ends[0],
    eb: ends[1],
    flow,
    onWire,
    most: () => most,
    pass: (ms: number) => {
      now += ms;
      links.forEach((l) => l.tick());
    },
  };
}

describe('SerialLink', () => {
  it.each([1, 2, 7, Infinity])('delivers messages in order when cut into %s bytes', (cut) => {
    const p = pair(cut);
    const messages = ['a', '', 'שלום 👋'.repeat(300), '{"x":"\\n"}'];
    messages.forEach((m) => p.a.send(m));
    p.flow();
    expect(p.eb.got).toEqual(messages);
  });

  it('sends a large message in confirmed pieces, never more than the window at once', () => {
    const p = pair();
    const big = 'x'.repeat(200_000);
    p.a.send(big);
    expect(p.onWire(0)).toBeLessThanOrEqual(8192);
    expect(p.a.backlog).toBeGreaterThan(190_000);
    p.flow();
    expect(p.eb.got).toEqual([big]);
    expect(p.most()).toBeLessThan(9000);
    expect(p.a.backlog).toBe(0);
  });

  it('large messages both ways at once do not block each other', () => {
    const p = pair();
    p.a.send('a'.repeat(100_000));
    p.b.send('b'.repeat(100_000));
    p.flow();
    expect([p.ea.got[0]?.length, p.eb.got[0]?.length]).toEqual([100_000, 100_000]);
  });

  it('many small messages keep flowing: the window is given back', () => {
    const p = pair();
    for (let i = 0; i < 5000; i++) {
      p.a.send(`m${i}`);
      if (i % 50 === 0) p.flow();
    }
    p.flow();
    expect(p.eb.got).toHaveLength(5000);
    expect(p.a.backlog).toBe(0);
  });

  it('inFlight stays small while the other side keeps up, and grows when it does not', () => {
    const p = pair();
    for (let i = 0; i < 200; i++) {
      p.a.send('{"type":"input.pointer","dx":3,"dy":-2}');
      p.flow();
    }
    expect(p.a.inFlight).toBeLessThan(300);
    for (let i = 0; i < 20; i++) p.a.send('{"type":"input.pointer","dx":3,"dy":-2}');
    expect(p.a.inFlight).toBeGreaterThan(600);
  });

  it('pings a silent side once, and gives up when nothing comes back', () => {
    const p = pair();
    p.pass(5000);
    p.pass(1000);
    expect(p.onWire(0)).toBe(3); // one ping
    p.flow(); // answered
    p.pass(6000);
    expect(p.ea.closed).toEqual([]);
    p.ea.wire.length = p.eb.wire.length = 0; // out of range
    p.pass(6000);
    expect(p.ea.closed).toEqual([[LINK_LOST, 'no answer']]);
    p.a.send('x');
    expect(p.onWire(0)).toBe(0);
  });

  it('close tells the other side why; each side hears it once', () => {
    const p = pair();
    p.a.close(4401, 'revoked');
    p.a.close(1000, 'again');
    p.flow();
    p.b.lost('port closed');
    expect(p.ea.closed).toEqual([[4401, 'revoked']]);
    expect(p.eb.closed).toEqual([[4401, 'revoked']]);
  });

  it('refuses a message over the limit before it is complete', () => {
    const p = pair();
    p.b.maxMessage = 4096;
    p.a.send('x'.repeat(4096));
    p.flow();
    expect(p.eb.got).toHaveLength(1);
    p.a.send('x'.repeat(50_000));
    p.flow();
    expect(p.eb.got).toHaveLength(1);
    expect(p.eb.closed).toEqual([[1009, 'message too big']]);
    expect(p.ea.closed).toEqual([[1009, 'message too big']]);
  });

  it.each([[[9, 0, 0]], [[0, 255, 255]], [[2, 0, 1, 5]]])('refuses bad data %j', (bytes) => {
    const p = pair();
    p.b.receive(new Uint8Array(bytes));
    expect(p.eb.closed).toEqual([[1002, 'bad frame']]);
  });
});
