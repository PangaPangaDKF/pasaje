// "Billetera de este teléfono": a devnet Solana key created once and kept in this browser's localStorage, so the rider
// can sign fares with NO internet (offline mode) and pay without installing a wallet app.
// HONEST LIMITS (documented for the pitch): the secret lives unencrypted in localStorage; clearing site data loses it
// (and the fares of its pass). Production plan: encrypt it with a PIN (WebCrypto) and bind it to the rider's main wallet
// (a device certificate signed by the owner, as pago-local does) so a lost phone can be revoked. Not needed for the demo.
import { Keypair } from "@solana/web3.js";
import { b64ToBytes, bytesToB64 } from "./tx.ts";
import type { KVStore } from "./offline.ts";

export const DEVICE_KEY = "pasaje:devnet:device-key";

export function loadDeviceKey(s: KVStore): Keypair | null {
  try {
    const raw = s.getItem(DEVICE_KEY);
    if (!raw) return null;
    const bytes = b64ToBytes(raw);
    return bytes.length === 64 ? Keypair.fromSecretKey(bytes) : null;
  } catch {
    return null;
  }
}

export function createDeviceKey(s: KVStore): Keypair {
  const existing = loadDeviceKey(s);
  if (existing) return existing; // never overwrite: its pass holds fares
  const kp = Keypair.generate();
  s.setItem(DEVICE_KEY, bytesToB64(kp.secretKey));
  return kp;
}
