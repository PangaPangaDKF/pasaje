// Coco Wallet link: who really signs inside Coco.
// MiniApp.getAddress() returns the user's Biconomy v2 SMART ACCOUNT, but MiniApp.signMessage() signs with the account's
// OWNER EOA (raw personal_sign). The Solana program checks recovered signer == pass.owner, so the EVM pass must belong
// to the EOA. This module: (1) issues a single-use nonce, (2) recovers the EOA from a fixed-format link message,
// (3) best-effort, READ-ONLY, checks on Polygon that this EOA owns the smart account (eth_call / eth_getCode only:
// no transaction, no money). Source: coco-mini-apps:sdk references/verify-signature.md (ECDSA module + factory).
import { randomBytes } from "node:crypto";
import { keccak_256 } from "@noble/hashes/sha3";
import { ApiError } from "./intents.mjs";
import { parseSignature65, recoverPersonalSigner } from "./evm.mjs";

// From the Coco skill (verify-signature.md). Polygon mainnet contracts; we only READ them.
export const ECDSA_MODULE = "0x0000001c5b32F37F5beA87BDD5374eB2aC54eA8e";
export const BICONOMY_FACTORY = "0x000000a56Aaca3e9a4C479ea6b6CD0DbcB6634F5";
export const DEFAULT_OWNER_RPC = "https://polygon-bor-rpc.publicnode.com";
export const LINK_TTL_S = 300;
const MAX_OPEN_NONCES = 5000;

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const selector = (sig) => `0x${Buffer.from(keccak_256(sig)).subarray(0, 4).toString("hex")}`;
const word = (hexNo0x) => hexNo0x.toLowerCase().padStart(64, "0");
const addrWord = (a) => word(a.slice(2));

/** Exact text the wallet signs. Every field is fixed so the server can rebuild and compare it. */
export function linkMessage({ cluster, smartAccount, nonce, expiry }) {
  return `PASAJE v1 link|${cluster}|${smartAccount.toLowerCase()}|${nonce}|${expiry}`;
}
export function parseLinkMessage(msg) {
  const m = typeof msg === "string" ? msg.match(/^PASAJE v1 link\|([a-z]+)\|(0x[0-9a-f]{40})\|([0-9a-f]{32})\|(\d{1,12})$/) : null;
  return m ? { cluster: m[1], smartAccount: m[2], nonce: m[3], expiry: Number(m[4]) } : null;
}

/** calldata helpers (hand-encoded; no viem in the API). */
export function getOwnerCalldata(smartAccount) {
  return `${selector("getOwner(address)")}${addrWord(smartAccount)}`;
}
export function counterfactualCalldata(eoa, index = 0n) {
  const init = `${selector("initForSmartAccount(address)").slice(2)}${addrWord(eoa)}`; // 36 bytes
  const len = init.length / 2;
  const padded = init.padEnd(Math.ceil(len / 32) * 64, "0");
  return `${selector("getAddressForCounterFactualAccount(address,bytes,uint256)")}${addrWord(ECDSA_MODULE)}${word((96).toString(16))}${word(BigInt(index).toString(16))}${word(len.toString(16))}${padded}`;
}
const addrFromWord = (ret) => (typeof ret === "string" && /^0x[0-9a-fA-F]{64,}$/.test(ret) ? `0x${ret.slice(2, 66).slice(24).toLowerCase()}` : null);

/** JSON-RPC caller with a timeout. */
export function ownerRpc(url = process.env.COCO_OWNER_RPC || DEFAULT_OWNER_RPC, fetchImpl = globalThis.fetch, timeoutMs = 6000) {
  let id = 0;
  return async (method, params) => {
    const r = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    const j = await r.json();
    if (j.error) throw new Error(`${method}: ${j.error.message}`);
    return j.result;
  };
}

/**
 * Does `eoa` own Coco smart account `smartAccount` on Polygon? Read-only.
 * -> { verified: boolean, how: "same-address"|"ecdsa-module"|"counterfactual"|"mismatch"|"rpc-error", detail? }
 */
export async function checkSmartAccountOwner(call, smartAccount, eoa) {
  const sa = smartAccount.toLowerCase(), e = eoa.toLowerCase();
  if (sa === e) return { verified: true, how: "same-address" };
  try {
    const code = await call("eth_getCode", [sa, "latest"]);
    if (code && code !== "0x") {
      const owner = addrFromWord(await call("eth_call", [{ to: ECDSA_MODULE, data: getOwnerCalldata(sa) }, "latest"]));
      return owner === e ? { verified: true, how: "ecdsa-module" } : { verified: false, how: "mismatch", detail: "getOwner differs" };
    }
    // not deployed yet: the factory predicts the address this EOA would get (index 0)
    const predicted = addrFromWord(await call("eth_call", [{ to: BICONOMY_FACTORY, data: counterfactualCalldata(e, 0n) }, "latest"]));
    return predicted === sa ? { verified: true, how: "counterfactual" } : { verified: false, how: "mismatch", detail: "counterfactual address differs" };
  } catch (err) {
    return { verified: false, how: "rpc-error", detail: String(err?.message ?? err).slice(0, 120) };
  }
}

export function createCocoLink({ cluster = process.env.CLUSTER || "devnet", nowS = () => Math.floor(Date.now() / 1000), call = null, ttlS = LINK_TTL_S } = {}) {
  const rpc = call ?? ownerRpc();
  const open = new Map(); // nonce -> expiry
  const prune = () => { const t = nowS(); for (const [n, exp] of open) if (exp < t) open.delete(n); };

  function nonce(smartAccount = null) {
    prune();
    if (open.size >= MAX_OPEN_NONCES) throw new ApiError("BUSY", 503, "demasiadas vinculaciones abiertas; intenta en un minuto");
    const n = randomBytes(16).toString("hex");
    const expiry = nowS() + ttlS;
    open.set(n, expiry);
    const out = { nonce: n, expiry, cluster };
    if (typeof smartAccount === "string" && ADDR.test(smartAccount)) out.message = linkMessage({ cluster, smartAccount, nonce: n, expiry });
    return out;
  }

  async function link(body) {
    const { smartAccount, message, signature } = body ?? {};
    if (typeof smartAccount !== "string" || !ADDR.test(smartAccount)) throw new ApiError("BAD_ADDRESS", 400, "smartAccount must be a 0x address");
    const p = parseLinkMessage(message);
    if (!p) throw new ApiError("BAD_MESSAGE", 400, "message is not a PASAJE v1 link message");
    if (p.cluster !== cluster) throw new ApiError("WRONG_CLUSTER", 400, `message is for ${p.cluster}, this API is ${cluster}`);
    if (p.smartAccount !== smartAccount.toLowerCase()) throw new ApiError("BAD_MESSAGE", 400, "message is for another account");
    const exp = open.get(p.nonce);
    if (exp === undefined || exp !== p.expiry) throw new ApiError("NONCE_UNKNOWN", 401, "nonce unknown or already used; ask for a new one");
    open.delete(p.nonce); // single use, whatever happens next
    if (p.expiry < nowS()) throw new ApiError("LINK_EXPIRED", 410, "la firma de vinculación venció; intenta de nuevo");
    const sig = parseSignature65(signature);
    if (!sig) throw new ApiError("BAD_SIGNATURE", 400, "signature must be 65 bytes hex (r||s||v)");
    const eoa = recoverPersonalSigner(message, sig);
    if (!eoa) throw new ApiError("BAD_SIGNATURE", 401, "could not recover the signer");
    const check = await checkSmartAccountOwner(rpc, p.smartAccount, eoa);
    return { owner: eoa, smartAccount: p.smartAccount, verified: check.verified, check: check.how, ...(check.detail ? { detail: check.detail } : {}) };
  }

  return { nonce, link, _open: open };
}
