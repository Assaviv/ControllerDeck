import { describe, expect, it } from 'vitest';
import { parseDeviceList, TrackDevicesParser } from './parser.js';

const frame = (payload: string) =>
  Buffer.byteLength(payload).toString(16).padStart(4, '0') + payload;

const LONG =
  'R5CT1234ABC            device usb:3-2 product:a54xeea model:SM_A546B device:a54x transport_id:4\n';

describe('parseDeviceList', () => {
  it('parses -l output', () => {
    expect(parseDeviceList(LONG)).toEqual([
      {
        serial: 'R5CT1234ABC',
        state: 'device',
        attrs: {
          usb: '3-2',
          product: 'a54xeea',
          model: 'SM_A546B',
          device: 'a54x',
          transport_id: '4',
        },
      },
    ]);
  });

  it('parses short tab-separated output and multiple states', () => {
    const out = parseDeviceList('AAA\tdevice\nBBB\tunauthorized\n\nCCC\toffline\n');
    expect(out.map((d) => [d.serial, d.state])).toEqual([
      ['AAA', 'device'],
      ['BBB', 'unauthorized'],
      ['CCC', 'offline'],
    ]);
  });

  it('reads "no permissions" as one state, short and long', () => {
    const why = '(user in plugdev group; are your udev rules wrong?)';
    const out = parseDeviceList(
      `AAA\tno permissions\n` +
        `???????????? no permissions ${why}; see [http://developer.android.com/tools/device.html] usb:1-2 transport_id:3\n`,
    );
    expect(out[0]).toEqual({ serial: 'AAA', state: 'no permissions', attrs: {} });
    expect(out[1]).toMatchObject({ serial: '????????????', state: 'no permissions' });
    expect(out[1]!.attrs).toMatchObject({ usb: '1-2', transport_id: '3' });
  });

  it('returns [] for an empty list', () => {
    expect(parseDeviceList('')).toEqual([]);
  });
});

describe('TrackDevicesParser', () => {
  it('handles the empty snapshot', () => {
    expect(new TrackDevicesParser().push('0000')).toEqual([[]]);
  });

  it('reassembles frames split across chunks and several frames in one chunk', () => {
    const p = new TrackDevicesParser();
    const stream = frame('X1\tunauthorized\n') + frame(LONG) + frame('');
    expect(p.push(stream.slice(0, 3))).toEqual([]);
    expect(p.push(stream.slice(3, 15))).toEqual([]);
    const rest = p.push(stream.slice(15));
    expect(rest).toHaveLength(3);
    expect(rest[0]?.[0]).toMatchObject({ serial: 'X1', state: 'unauthorized' });
    expect(rest[1]?.[0]).toMatchObject({ serial: 'R5CT1234ABC', state: 'device' });
    expect(rest[2]).toEqual([]);
  });

  it('throws on a corrupt header', () => {
    expect(() => new TrackDevicesParser().push('zzzzhello')).toThrow(/bad track-devices header/);
  });
});
