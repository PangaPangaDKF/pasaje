import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, Message, PublicKey, Transaction } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519";
import {
  buildOfflineMessage, signOffline, smsBody, parseSmsBody, qrPayload, parseQrPayload, isGsm7Safe, smsHref, SMS_MAX,
  availableSlots, saveKit, loadKit, markUsed, usedSlots, findUnit, checkTemplate, offlineCountText, type OfflineKit,
} from "../lib/offline.ts";
import { b58encode, b58decode } from "../lib/base58.ts";
import { createDeviceKey, loadDeviceKey } from "../lib/device-key.ts";

const PROGRAM = new PublicKey("27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn").toBase58();
const rider = Keypair.generate();
const relayer = Keypair.generate().publicKey.toBase58();
const pk = () => Keypair.generate().publicKey.toBase58();

function kitFor(owner = rider.publicKey.toBase58()): OfflineKit {
  return {
    owner, program: PROGRAM, relayer, sms_number: "2777",
    slots: [1, 2, 3].map((k) => ({ k, nonce_account: pk(), nonce_value: pk() })),
    units: [{ name: "Unidad 14", route: "Petare–Chacao", fare_ix: { program_id: PROGRAM, keys: [{ pubkey: owner, is_signer: true, is_writable: false }, { pubkey: pk(), is_signer: false, is_writable: true }], data_b64: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 1, 0, 0, 0, 0, 0, 0, 0]).toString("base64") } }],
  };
}

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

test("phone signs offline; server rebuilds IDENTICAL bytes and the signature verifies (fee payer = relayer, ix0 = AdvanceNonce)", () => {
  const kit = kitFor();
  const unit = findUnit(kit, "unidad   14")!;
  const { message, signature } = signOffline(kit, kit.slots[0], unit, rider);
  const server = buildOfflineMessage(kit, kit.slots[0], unit.fare_ix);
  assert.deepEqual(Buffer.from(server), Buffer.from(message));
  assert.equal(ed25519.verify(signature, server, rider.publicKey.toBytes()), true);
  const tx = Transaction.populate(Message.from(Buffer.from(server)));
  assert.equal(tx.feePayer?.toBase58(), relayer);
  assert.equal(tx.instructions[0].programId.toBase58(), "11111111111111111111111111111111");
  assert.equal(tx.recentBlockhash, kit.slots[0].nonce_value);
  // a different slot (nonce) is a different message: the old signature does not verify there
  assert.equal(ed25519.verify(signature, buildOfflineMessage(kit, kit.slots[1], unit.fare_ix), rider.publicKey.toBytes()), false);
});

test("templates asking for other signers, or another program, are refused before signing", () => {
  const kit = kitFor();
  const bad = structuredClone(kit.units[0].fare_ix);
  bad.keys.push({ pubkey: pk(), is_signer: true, is_writable: false });
  assert.throws(() => checkTemplate(kit, bad), /firmas que no son tuyas/);
  assert.throws(() => checkTemplate(kit, { ...kit.units[0].fare_ix, program_id: pk() }), /programa/);
  assert.throws(() => signOffline(kitFor(pk()), kit.slots[0], kitFor(pk()).units[0], rider), /no es la dueña/);
});

test("SMS body round trip: PSJ <unidad> <k> <firma>, ONE SMS (<= 160), GSM-7 safe, sms: link", () => {
  const kit = kitFor();
  const { signature } = signOffline(kit, kit.slots[2], kit.units[0], rider);
  const body = smsBody("Unidad 14", 3, signature);
  assert.match(body, /^PSJ 14 3 [1-9A-HJ-NP-Za-km-z]{64,88}$/);
  assert.ok(body.length <= SMS_MAX, `length ${body.length}`);
  assert.equal(isGsm7Safe(body), true);
  const back = parseSmsBody(body)!;
  assert.equal(back.unit, "14");
  assert.equal(back.k, 3);
  assert.deepEqual(Buffer.from(back.signature), Buffer.from(signature));
  // worst case: longest unit slug (32) + two-digit slot still fits one SMS
  const worst = smsBody("a".repeat(32), 99, new Uint8Array(64).fill(255));
  assert.ok(worst.length <= SMS_MAX, `worst ${worst.length}`);
  assert.equal(smsHref("2777", "PSJ 14 1 x"), "sms:2777?body=PSJ%2014%201%20x");
  assert.equal(parseSmsBody("PSJ 14 1 0OIl"), null);
  assert.equal(parseSmsBody("hola"), null);
});

test("signed QR payload round trip carries the owner; junk is refused", () => {
  const kit = kitFor();
  const { signature } = signOffline(kit, kit.slots[0], kit.units[0], rider);
  const q = qrPayload(kit.owner, "Unidad 14", 1, signature);
  const p = parseQrPayload(q)!;
  assert.equal(p.owner, kit.owner);
  assert.equal(p.unit, "14");
  assert.equal(p.k, 1);
  assert.deepEqual(Buffer.from(p.signature), Buffer.from(signature));
  assert.equal(parseQrPayload(q.replace("PSJ1", "PSJ2")), null);
  assert.equal(parseQrPayload("https://pasaje.app/pagar/14"), null);
});

test("base58 round trip incl. leading zeros", () => {
  for (const b of [new Uint8Array([0, 0, 1, 2]), new Uint8Array(64).fill(7), new Uint8Array(32)]) assert.deepEqual(b58decode(b58encode(b)), b);
  assert.equal(b58encode(rider.publicKey.toBytes()), rider.publicKey.toBase58());
  assert.equal(b58decode("0OIl"), null);
});

test("local cache: K slots, used ones disappear, a new setup resets; count text", () => {
  const s = mem();
  const kit = kitFor();
  kit.slots[1].used = true; // server says consumed on chain
  saveKit(s, kit);
  assert.equal(loadKit(s, kit.owner)!.slots.length, 3);
  assert.deepEqual(availableSlots(kit, usedSlots(s, kit.owner)).map((x) => x.k), [1, 3]);
  markUsed(s, kit.owner, 1);
  markUsed(s, kit.owner, 1);
  assert.deepEqual(usedSlots(s, kit.owner), [1]);
  assert.deepEqual(availableSlots(kit, usedSlots(s, kit.owner)).map((x) => x.k), [3]);
  saveKit(s, kitFor());
  assert.deepEqual(usedSlots(s, kit.owner), []);
  assert.equal(offlineCountText(2), "Pagos offline disponibles: 2");
});

test("device key: created once, never overwritten, survives reload", () => {
  const s = mem();
  assert.equal(loadDeviceKey(s), null);
  const a = createDeviceKey(s);
  const b = createDeviceKey(s);
  assert.equal(a.publicKey.toBase58(), b.publicKey.toBase58());
  assert.equal(loadDeviceKey(s)!.publicKey.toBase58(), a.publicKey.toBase58());
});
