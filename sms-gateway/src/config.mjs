// Runtime paths and server secrets. Data lives OUTSIDE git: ~/.local/share/pasaje-sms/ (or PASAJE_SMS_DATA);
// secrets in ~/.config/pasaje-sms/ (or PASAJE_SMS_CONFIG), created with mode 600 on first use, never printed.
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DATA_DIR = process.env.PASAJE_SMS_DATA || join(homedir(), '.local/share/pasaje-sms');
export const CONFIG_DIR = process.env.PASAJE_SMS_CONFIG || join(homedir(), '.config/pasaje-sms');

export function ensureDir(d) { if (!existsSync(d)) mkdirSync(d, { recursive: true, mode: 0o700 }); return d; }

// Reads a secret from env (hex/base64 text) or file; creates a random one when missing. Returns a Buffer.
export function loadOrCreateSecret(name, { envVar, bytes = 32, dir = CONFIG_DIR } = {}) {
  if (envVar && process.env[envVar]) return Buffer.from(process.env[envVar], 'utf8');
  ensureDir(dir);
  const p = join(dir, name);
  if (!existsSync(p)) { writeFileSync(p, randomBytes(bytes).toString('base64'), { mode: 0o600 }); chmodSync(p, 0o600); }
  return Buffer.from(readFileSync(p, 'utf8').trim(), 'base64');
}

export function readJsonIfExists(p) { try { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; } catch { return null; } }
