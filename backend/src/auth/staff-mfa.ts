import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { config } from '../config.js';

const stepSeconds = 30;
const binding = (userId: string) => Buffer.from('classroom-staff-mfa:' + userId);

export function mfaReady() {
  return Boolean(config.STAFF_MFA_KEY);
}

export function encryptMfaSecret(userId: string, input: string) {
  if (!config.STAFF_MFA_KEY) throw new Error('Staff MFA is not configured.');
  const secret = Secret.fromBase32(input);
  if (secret.bytes.byteLength < 20) throw new Error('Use a secret of at least 160 bits.');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(config.STAFF_MFA_KEY, 'hex'), nonce);
  cipher.setAAD(binding(userId));
  const encrypted = Buffer.concat([cipher.update(secret.base32, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function otpCounter(userId: string, encryptedKey: string, code: string) {
  if (!config.STAFF_MFA_KEY) return null;
  const encoded = Buffer.from(encryptedKey, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(config.STAFF_MFA_KEY, 'hex'), encoded.subarray(0, 12));
  decipher.setAAD(binding(userId));
  decipher.setAuthTag(encoded.subarray(12, 28));
  const secret = Buffer.concat([decipher.update(encoded.subarray(28)), decipher.final()]).toString('utf8');
  const now = Date.now();
  const delta = new TOTP({ secret, period: stepSeconds, algorithm: 'SHA1', digits: 6 })
    .validate({ token: code, timestamp: now, window: 1 });
  return delta === null ? null : BigInt(Math.floor(now / (stepSeconds * 1000)) + delta);
}
