import { gunzipSync, gzipSync } from 'zlib';
import { encodeFrame } from './recording.service';

describe('console recording format', () => {
  it('stores frames as [ms][length][bytes] that a player can read back in order', () => {
    const file = gzipSync(Buffer.concat([encodeFrame(0, Buffer.from('RFB 003.008\n')), encodeFrame(1530, Buffer.from([0, 0, 0, 1]))]));
    const raw = gunzipSync(file);
    const frames: Array<{ ms: number; data: Buffer }> = [];
    for (let o = 0; o < raw.length; ) {
      const len = raw.readUInt32BE(o + 4);
      frames.push({ ms: raw.readUInt32BE(o), data: raw.subarray(o + 8, o + 8 + len) });
      o += 8 + len;
    }
    expect(frames.map((f) => f.ms)).toEqual([0, 1530]);
    expect(frames[0].data.toString()).toBe('RFB 003.008\n');
  });
});
