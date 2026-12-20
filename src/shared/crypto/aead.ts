import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** AES-256-GCM over bytes. Output: iv[12] ‖ tag[16] ‖ ciphertext (28 bytes longer than the input). Key: base64 of 32 bytes. */
export function encryptBytes(plain: Uint8Array, keyB64: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), iv);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]);
}

export function decryptBytes(buf: Uint8Array, keyB64: string): Buffer {
  // A payload shorter than iv + tag would otherwise hand GCM a truncated tag.
  if (buf.length < 28) throw new Error('Invalid ciphertext');
  const b = Buffer.from(buf);
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), b.subarray(0, 12), {
    authTagLength: 16,
  });
  decipher.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([decipher.update(b.subarray(28)), decipher.final()]);
}

/** Text form: base64(iv[12] ‖ tag[16] ‖ ciphertext). */
export const encrypt = (plaintext: string, keyB64: string): string =>
  encryptBytes(Buffer.from(plaintext, 'utf8'), keyB64).toString('base64');

export const decrypt = (payloadB64: string, keyB64: string): string =>
  decryptBytes(Buffer.from(payloadB64, 'base64'), keyB64).toString('utf8');
