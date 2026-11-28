// OFFLINE with an EXTERNAL wallet (owner's phone test 2026-11-28): Phantom/Solflare cannot sign without data, so the
// page keeps a DELEGATE key in this browser (separate slot from the device wallet), the owner authorises it once with
// set_sms_delegate (wallet signs the tx, relayer pays), the offline kit is prepared with the OWNER's signMessage proof,
// and offline the delegate signs sms_pay_fare. Revoke = "Quitar".
import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, VersionedMessage, VersionedTransaction, TransactionMessage, PublicKey } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha2";
import { signOffline, smsBody, parseSmsBody, qrPayload, saveKit, loadKit, clearKit, setupMessage, type OfflineKit } from "../lib/offline.ts";
import { b58decode, b58encode } from "../lib/base58.ts";
import { createDeviceKey, loadDeviceKey, createDelegateKey, loadDelegateKey } from "../lib/device-key.ts";
import { prepareDelegateKit, revokeDelegate, messageSignerB58, DELEGATE_CAP, DELEGATE_COPY, LAST_DELEGATE_OWNER } from "../lib/offline-delegate.ts";

const PROGRAM = "27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn";
const pk = () => Keypair.generate().publicKey.toBase58();
const owner = Keypair.generate(); // stands in for the Phantom key
const delegate = Keypair.generate();
function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}
function kitFor(): OfflineKit {
  return {
    owner: owner.publicKey.toBase58(), program: PROGRAM, relayer: pk(), treasury: pk(), sms_number: "2525", mode: "delegate", delegate: delegate.publicKey.toBase58(), max_per_day: 4,
    slots: [0, 1].map((k) => ({ k, address: pk(), value: pk() })), units: [{ name: "Unidad 14", route: "Petare–Chacao", driver_token: pk() }],
  };
}

test("delegate kit: the DELEGATE key signs sms_pay_fare (2nd signer = delegate, pass of the owner); the owner key or another key is refused", () => {
  const kit = kitFor();
  const { message, signature } = signOffline(kit, kit.slots[0], kit.units[0], delegate);
  assert.equal(ed25519.verify(b58decode(signature)!, message, delegate.publicKey.toBytes()), true);
  const m = VersionedMessage.deserialize(message);
  assert.equal(m.staticAccountKeys[0].toBase58(), kit.relayer, "fee payer = relayer");
  assert.equal(m.staticAccountKeys[1].toBase58(), kit.delegate, "the delegate signs");
  const disc = sha256(new TextEncoder().encode("global:sms_pay_fare")).subarray(0, 8);
  assert.deepEqual(Buffer.from(m.compiledInstructions[1].data.subarray(0, 8)), Buffer.from(disc));
  const pass = PublicKey.findProgramAddressSync([new TextEncoder().encode("farepass"), owner.publicKey.toBytes()], new PublicKey(PROGRAM))[0];
  assert.equal(m.staticAccountKeys[m.compiledInstructions[1].accountKeyIndexes[2]].toBase58(), pass.toBase58(), "the OWNER's pass pays");
  assert.throws(() => signOffline(kit, kit.slots[0], kit.units[0], owner), /no es la/);
  assert.throws(() => signOffline(kit, kit.slots[0], kit.units[0], Keypair.generate()), /no es la/);
});

test("SMS / QR say D<k>; one SMS; owner-mode strings unchanged", () => {
  const kit = kitFor();
  const { signature } = signOffline(kit, kit.slots[1], kit.units[0], delegate);
  const body = smsBody("Unidad 14", 1, signature, "delegate");
  assert.match(body, /^PSJ unidad 14 D1 [1-9A-HJ-NP-Za-km-z]{86,88}$/);
  assert.ok(body.length <= 160);
  assert.deepEqual(parseSmsBody(body), { unit: "unidad 14", k: 1, signature, mode: "delegate" });
  assert.deepEqual(parseSmsBody(`PSJ unidad 14 1 ${signature}`), { unit: "unidad 14", k: 1, signature });
  assert.ok(qrPayload(kit.owner, "Unidad 14", 1, signature, "delegate").startsWith(`PSJ1.${kit.owner}.unidad_14.D1.`));
  assert.ok(qrPayload(kit.owner, "Unidad 14", 1, signature).startsWith(`PSJ1.${kit.owner}.unidad_14.1.`));
});

test("delegate key: its own storage slot, created once, never touches the device wallet key; kits are kept per owner and can be cleared", () => {
  const s = mem();
  const dev = createDeviceKey(s);
  assert.equal(loadDelegateKey(s), null);
  const d1 = createDelegateKey(s);
  const d2 = createDelegateKey(s);
  assert.equal(d1.publicKey.toBase58(), d2.publicKey.toBase58());
  assert.notEqual(d1.publicKey.toBase58(), dev.publicKey.toBase58());
  assert.equal(loadDeviceKey(s)!.publicKey.toBase58(), dev.publicKey.toBase58(), "device key untouched");
  const kit = kitFor();
  saveKit(s, kit);
  assert.equal(loadKit(s, kit.owner)!.mode, "delegate");
  // a delegate kit without its delegate key is useless: ignored
  s.setItem(`pasaje:offline-kit:${kit.owner}`, JSON.stringify({ ...kit, delegate: undefined }));
  assert.equal(loadKit(s, kit.owner), null);
  saveKit(s, kit);
  clearKit(s, kit.owner);
  assert.equal(loadKit(s, kit.owner), null);
});

test("messageSignerB58: wallet-adapter signMessage(bytes) -> base58 signature over the exact UTF-8 string", async () => {
  const sign = messageSignerB58(async (bytes: Uint8Array) => ed25519.sign(bytes, owner.secretKey.slice(0, 32)));
  const msg = setupMessage(owner.publicKey.toBase58(), 1764300000);
  const sig = await sign(msg);
  assert.equal(ed25519.verify(b58decode(sig)!, new TextEncoder().encode(msg), owner.publicKey.toBytes()), true);
});

/** Fake API: on-chain delegate state + the calls the page makes. */
function fakeApi({ onChainDelegate = null as string | null, lagSetups = 0 } = {}) {
  const calls: { path: string; body?: unknown }[] = [];
  const relayer = pk(), treasury = pk();
  let chainDelegate = onChainDelegate;
  let lag = lagSetups;
  const unsignedTx = (o: string) => {
    const msg = new TransactionMessage({ payerKey: new PublicKey(relayer), recentBlockhash: pk(), instructions: [{ programId: new PublicKey(PROGRAM), keys: [{ pubkey: new PublicKey(o), isSigner: true, isWritable: false }], data: Buffer.from([1]) }] }).compileToV0Message();
    return Buffer.from(new VersionedTransaction(msg).serialize()).toString("base64");
  };
  const api = {
    calls,
    offlineSlots: async (o: string) => { calls.push({ path: "slots" }); return { owner: o, program: PROGRAM, relayer, treasury, slots: [], ...(chainDelegate ? { delegate: chainDelegate, sms_max_per_day: 4 } : {}) }; },
    offlineDelegateIntent: async (body: { owner: string; delegate?: string; max_fares_per_day?: number; revoke?: boolean }) => {
      calls.push({ path: "intent", body });
      return { owner: body.owner, ...(body.revoke ? { revoke: true } : { delegate: body.delegate, max_fares_per_day: body.max_fares_per_day ?? 4 }), fee_payer: relayer, tx: unsignedTx(body.owner) };
    },
    submit: async (tx: string) => {
      calls.push({ path: "submit", body: tx });
      const last = [...calls].reverse().find((c) => c.path === "intent")!.body as { delegate?: string; revoke?: boolean };
      chainDelegate = last.revoke ? null : last.delegate!;
      return { signature: "sig", explorer: "x" };
    },
    offlineSetup: async (body: { owner: string; ts: number; proof: string; delegate?: string }) => {
      calls.push({ path: "setup", body });
      if (body.delegate && (lag-- > 0 || body.delegate !== chainDelegate)) {
        const e = Object.assign(new Error("autoriza primero"), { code: "DELEGATE_NOT_SET", status: 409 });
        throw e;
      }
      return { owner: body.owner, program: PROGRAM, relayer, treasury, sms_number: "2525", mode: "delegate", delegate: body.delegate, sms_max_per_day: 4, slots: [{ k: 0, address: pk(), value: pk() }] };
    },
    units: async () => [{ name: "Unidad 14", route: "R", active: true, driver_token: pk() }, { name: "Unidad 9", active: false, driver_token: pk() }, { name: "Sin cuenta" }],
  };
  return api;
}

test("prepareDelegateKit: not yet authorised -> wallet signs set_sms_delegate (cap 4) -> submit -> setup with the OWNER's signMessage proof + delegate -> kit", async () => {
  const api = fakeApi({ lagSetups: 1 }); // the first setup right after the authorisation still sees the old state
  const o = owner.publicKey.toBase58();
  const signed: string[] = [];
  const signTx = async (b64: string) => { signed.push(b64); return b64; };
  const signMessage = messageSignerB58(async (bytes: Uint8Array) => ed25519.sign(bytes, owner.secretKey.slice(0, 32)));
  const kit = await prepareDelegateKit({ api, owner: o, delegate: delegate.publicKey.toBase58(), signTx, signMessage, sleep: async () => {}, nowS: () => 1764300000 });
  assert.equal(DELEGATE_CAP, 4);
  assert.deepEqual(api.calls.find((c) => c.path === "intent")!.body, { owner: o, delegate: delegate.publicKey.toBase58(), max_fares_per_day: 4 });
  assert.equal(signed.length, 1, "the wallet signs the authorisation once");
  const setup = api.calls.filter((c) => c.path === "setup").at(-1)!.body as { owner: string; ts: number; proof: string; delegate: string };
  assert.equal(setup.delegate, delegate.publicKey.toBase58());
  assert.equal(ed25519.verify(b58decode(setup.proof)!, new TextEncoder().encode(setupMessage(o, setup.ts)), owner.publicKey.toBytes()), true, "proof = OWNER signMessage over the existing challenge");
  assert.equal(kit.mode, "delegate");
  assert.equal(kit.delegate, delegate.publicKey.toBase58());
  assert.equal(kit.owner, o);
  assert.equal(kit.max_per_day, 4);
  assert.deepEqual(kit.units.map((u) => u.name), ["Unidad 14"], "only active units with a payout account");
});

test("prepareDelegateKit: already authorised on-chain -> no wallet transaction, only the setup proof; Spanish copy says the cap and how to remove it", async () => {
  const api = fakeApi({ onChainDelegate: delegate.publicKey.toBase58() });
  let txs = 0;
  const kit = await prepareDelegateKit({ api, owner: owner.publicKey.toBase58(), delegate: delegate.publicKey.toBase58(), signTx: async (b) => { txs++; return b; },
    signMessage: messageSignerB58(async (bytes: Uint8Array) => ed25519.sign(bytes, owner.secretKey.slice(0, 32))), sleep: async () => {} });
  assert.equal(txs, 0);
  assert.equal(api.calls.some((c) => c.path === "intent"), false);
  assert.equal(kit.mode, "delegate");
  assert.equal(DELEGATE_COPY(4), "Autoriza una vez con tu billetera: este teléfono podrá pagar hasta 4 pasajes por día sin internet. Puedes quitarlo cuando quieras.");
  assert.equal(LAST_DELEGATE_OWNER, "pasaje:offline-delegate-owner");
});

test("prepareDelegateKit: a delegate that never shows up on-chain fails honestly (no fake kit)", async () => {
  const api = fakeApi({ lagSetups: 99 });
  await assert.rejects(prepareDelegateKit({ api, owner: owner.publicKey.toBase58(), delegate: delegate.publicKey.toBase58(), signTx: async (b) => b,
    signMessage: messageSignerB58(async (bytes: Uint8Array) => ed25519.sign(bytes, owner.secretKey.slice(0, 32))), sleep: async () => {} }), (e: { code?: string }) => e.code === "DELEGATE_NOT_SET");
});

test("revokeDelegate ('Quitar'): wallet signs revoke_sms_delegate, submitted through the relayer", async () => {
  const api = fakeApi({ onChainDelegate: delegate.publicKey.toBase58() });
  let txs = 0;
  await revokeDelegate({ api, owner: owner.publicKey.toBase58(), signTx: async (b) => { txs++; return b; } });
  assert.deepEqual(api.calls.find((c) => c.path === "intent")!.body, { owner: owner.publicKey.toBase58(), revoke: true });
  assert.equal(txs, 1);
  assert.equal(api.calls.at(-1)!.path, "submit");
  void b58encode;
});
