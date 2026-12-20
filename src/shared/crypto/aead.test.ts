import { describe, expect, it } from 'vitest';
import { decrypt, decryptBytes, encrypt, encryptBytes } from './aead';

const key = Buffer.alloc(32, 7).toString('base64');

describe('aead', () => {
  it('round-trips text', () =>
    expect(decrypt(encrypt('JBSWY3DPEHPK3PXP', key), key)).toBe('JBSWY3DPEHPK3PXP'));
  it('uses a fresh IV each time', () => expect(encrypt('x', key)).not.toBe(encrypt('x', key)));
  it('rejects tampered ciphertext', () => {
    const c = Buffer.from(encrypt('secret', key), 'base64');
    c[c.length - 1]! ^= 1;
    expect(() => decrypt(c.toString('base64'), key)).toThrow();
  });
  it('rejects a payload too short to hold iv and tag', () => {
    const c = Buffer.from(encrypt('secret', key), 'base64');
    expect(() => decrypt(c.subarray(0, 20).toString('base64'), key)).toThrow(/Invalid ciphertext/);
  });
  it('rejects the wrong key', () =>
    expect(() => decrypt(encrypt('s', key), Buffer.alloc(32, 8).toString('base64'))).toThrow());

  it('round-trips bytes, adds exactly 28 bytes and rejects tampering', () => {
    const plain = Uint8Array.from([0, 255, 1, 2, 3]);
    const c = encryptBytes(plain, key);
    expect(c.length).toBe(plain.length + 28);
    expect([...decryptBytes(c, key)]).toEqual([...plain]);
    c[c.length - 1]! ^= 1;
    expect(() => decryptBytes(c, key)).toThrow();
    expect(() => decryptBytes(new Uint8Array(10), key)).toThrow(/Invalid ciphertext/);
  });
});
