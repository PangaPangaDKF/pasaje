// Off-chain check of a Coco personal_sign before we spend relayer fees (the chain re-checks with the precompile).
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { personalSignBytes } from "./program-contract.mjs";

export function parseSignature65(sig) {
  const hex = typeof sig === "string" ? sig.replace(/^0x/, "") : "";
  if (!/^[0-9a-fA-F]{130}$/.test(hex)) return null;
  return Buffer.from(hex, "hex");
}

/** -> "0x…" lowercase address that signed `message` with personal_sign, or null. */
export function recoverPersonalSigner(message, sig65) {
  try {
    let v = sig65[64];
    if (v >= 27) v -= 27;
    if (v !== 0 && v !== 1) return null;
    const s = secp256k1.Signature.fromCompact(sig65.subarray(0, 64)).addRecoveryBit(v);
    if (s.hasHighS()) return null; // malleable form; Coco/ethers always produce low-s
    const pub = s.recoverPublicKey(keccak_256(personalSignBytes(message))).toRawBytes(false);
    return `0x${Buffer.from(keccak_256(pub.subarray(1))).subarray(12).toString("hex")}`;
  } catch { return null; }
}

/** Test helper: personal_sign with a raw private key -> 65-byte r||s||v (v = 27/28). */
export function personalSign(message, privKey) {
  const s = secp256k1.sign(keccak_256(personalSignBytes(message)), privKey);
  return Buffer.concat([Buffer.from(s.toCompactRawBytes()), Buffer.from([27 + s.recovery])]);
}
export function evmAddressOf(privKey) {
  const pub = secp256k1.getPublicKey(privKey, false);
  return `0x${Buffer.from(keccak_256(pub.subarray(1))).subarray(12).toString("hex")}`;
}
