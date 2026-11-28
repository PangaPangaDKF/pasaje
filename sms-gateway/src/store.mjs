// JSON-file store with atomic writes (tmp + rename, mode 600). No raw phone, PIN or OTP secret at rest:
//  - riders are keyed by HMAC-SHA256(masterKey, phone_e164)  (lookup without storing the number)
//  - PIN = scrypt hash; OTP secret = AES-256-GCM encrypted with a key derived from masterKey.
import { createHmac, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ensureDir } from './config.mjs';

const EMPTY = () => ({ version: 1, units: {}, riders: {}, enrollments: {}, messages: {}, rate: {} });

export function createStore({ file = null, masterKey }) {
  if (!masterKey || masterKey.length < 16) throw new Error('MASTER_KEY_REQUIRED');
  const encKey = createHmac('sha256', masterKey).update('pasaje-sms/otp-secret/v1').digest();
  const idKey = createHmac('sha256', masterKey).update('pasaje-sms/phone-id/v1').digest();
  let db = EMPTY();
  if (file && existsSync(file)) db = { ...EMPTY(), ...JSON.parse(readFileSync(file, 'utf8')) };

  const store = {
    get db() { return db; },
    save() {
      if (!file) return;
      ensureDir(dirname(file));
      const tmp = join(dirname(file), `.psms-${process.pid}-${randomBytes(4).toString('hex')}.tmp`);
      writeFileSync(tmp, JSON.stringify(db), { mode: 0o600 });
      renameSync(tmp, file);
    },
    phoneKey(e164) { return createHmac('sha256', idKey).update(e164).digest('hex'); },
    encrypt(buf) {
      const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', encKey, iv);
      const ct = Buffer.concat([c.update(buf), c.final()]);
      return { iv: iv.toString('base64'), ct: ct.toString('base64'), tag: c.getAuthTag().toString('base64') };
    },
    decrypt(rec) {
      const d = createDecipheriv('aes-256-gcm', encKey, Buffer.from(rec.iv, 'base64'));
      d.setAuthTag(Buffer.from(rec.tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(rec.ct, 'base64')), d.final()]);
    },
  };
  return store;
}
