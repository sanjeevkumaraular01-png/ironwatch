import { desEncryptBlock, vncAuthResponse } from './vnc-des';

describe('VNC DES', () => {
  it('matches the classic DES test vector', () => {
    const out = desEncryptBlock(Buffer.from('133457799BBCDFF1', 'hex'), Buffer.from('0123456789ABCDEF', 'hex'));
    expect(out.toString('hex').toUpperCase()).toBe('85E813540F0AB405');
  });

  it('matches the FIPS 81 known-answer vector', () => {
    const out = desEncryptBlock(Buffer.from('0123456789abcdef', 'hex'), Buffer.from('4e6f772069732074', 'hex'));
    expect(out.toString('hex')).toBe('3fa40e8a984d4815');
  });

  it('answers a VNC challenge with the bit-reversed password key', () => {
    const challenge = Buffer.alloc(16, 0);
    const a = vncAuthResponse(challenge, 'password');
    // "password" with each byte's bits reversed is the DES key 0e86cece ee f64e26
    const key = Buffer.from('password', 'latin1').map((b) => parseInt(b.toString(2).padStart(8, '0').split('').reverse().join(''), 2));
    expect(a.subarray(0, 8)).toEqual(desEncryptBlock(key, Buffer.alloc(8)));
    expect(a).toHaveLength(16);
    // Only the first 8 characters count
    expect(vncAuthResponse(challenge, 'password-and-more')).toEqual(a);
  });
});
