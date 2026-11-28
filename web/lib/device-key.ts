// "Billetera de este teléfono": a devnet Solana key created once and kept in this browser's localStorage, so the rider
// can sign fares with NO internet (offline mode) and pay without installing a wallet app.
// HONEST LIMITS (documented for the pitch): the secret lives unencrypted in localStorage; clearing site data loses it
// (and the fares of its pass). Production plan: encrypt it with a PIN (WebCrypto) and bind it to the rider's main wallet
// (a device certificate signed by the owner, as pago-local does) so a lost phone can be revoked. Not needed for the demo.
import { Keypair } from "@solana/web3.js";
import { b64ToBytes, bytesToB64 } from "./tx.ts";
import type { KVStore } from "./offline.ts";

export const DEVICE_KEY = "pasaje:devnet:device-key";
// Separate slot "delegate": the key an EXTERNAL wallet (Phantom/Solflare) authorises as its pass's SMS delegate so this
// phone can pay offline. It owns no pass and holds no fares; the owner caps it per day and can revoke it on-chain.
export const DELEGATE_KEY = "pasaje:devnet:delegate-key";

function loadKey(s: KVStore, slot: string): Keypair | null {
  try {
    const raw = s.getItem(slot);
    if (!raw) return null;
    const bytes = b64ToBytes(raw);
    return bytes.length === 64 ? Keypair.fromSecretKey(bytes) : null;
  } catch {
    return null;
  }
}
function createKey(s: KVStore, slot: string): Keypair {
  const existing = loadKey(s, slot);
  if (existing) return existing; // never overwrite: a pass (device) or an on-chain authorisation (delegate) points at it
  const kp = Keypair.generate();
  s.setItem(slot, bytesToB64(kp.secretKey));
  return kp;
}

export const loadDeviceKey = (s: KVStore): Keypair | null => loadKey(s, DEVICE_KEY);
export const createDeviceKey = (s: KVStore): Keypair => createKey(s, DEVICE_KEY);
export const loadDelegateKey = (s: KVStore): Keypair | null => loadKey(s, DELEGATE_KEY);
export const createDelegateKey = (s: KVStore): Keypair => createKey(s, DELEGATE_KEY);
