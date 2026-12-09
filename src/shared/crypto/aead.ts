import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** AES-256-GCM. Output: base64(iv[12] ‖ tag[16] ‖ ciphertext). Key: base64 of 32 bytes. */
export function encrypt(plaintext: string, keyB64: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
}

export function decrypt(payloadB64: string, keyB64: string): string {
  const buf = Buffer.from(payloadB64, 'base64');
  // A payload shorter than iv + tag would otherwise hand GCM a truncated tag.
  if (buf.length < 28) throw new Error('Invalid ciphertext');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), buf.subarray(0, 12), {
    authTagLength: 16,
  });
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
}
