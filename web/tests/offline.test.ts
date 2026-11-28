import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, VersionedMessage } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519";
import {
  buildOfflineMessage, fareInput, signOffline, smsBody, parseSmsBody, qrPayload, parseQrPayload, isGsm7Safe, smsHref, SMS_MAX,
  availableSlots, saveKit, loadKit, markUsed, usedSlots, findUnit, offlineCountText, type OfflineKit,
} from "../lib/offline.ts";
import { b58encode, b58decode } from "../lib/base58.ts";
import { createDeviceKey, loadDeviceKey } from "../lib/device-key.ts";

const PROGRAM = "27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn";
const rider = Keypair.generate();
const pk = () => Keypair.generate().publicKey.toBase58();
const relayer = pk();

function kitFor(owner = rider.publicKey.toBase58()): OfflineKit {
  return {
    owner, program: PROGRAM, relayer, treasury: pk(), sms_number: "2525",
    slots: [0, 1, 2].map((k) => ({ k, address: pk(), value: pk() })),
    units: [{ name: "Unidad 14", route: "Petare–Chacao", driver_token: pk() }],
  };
}
function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

test("phone signs offline: v0 message, fee payer = relayer, ix0 = AdvanceNonce, blockhash = nonce value; other slot != same message", () => {
  const kit = kitFor();
  const unit = findUnit(kit, "unidad   14")!;
  const { message, signature } = signOffline(kit, kit.slots[0], unit, rider);
  assert.equal(ed25519.verify(b58decode(signature)!, message, rider.publicKey.toBytes()), true);
  const m = VersionedMessage.deserialize(message);
  assert.equal(m.version, 0);
  assert.equal(m.staticAccountKeys[0].toBase58(), relayer);
  assert.equal(m.staticAccountKeys[1].toBase58(), kit.owner);
  assert.equal(m.recentBlockhash, kit.slots[0].value);
  assert.equal(m.staticAccountKeys[m.compiledInstructions[0].programIdIndex].toBase58(), "11111111111111111111111111111111");
  const other = buildOfflineMessage(fareInput(kit, kit.slots[1], unit));
  assert.equal(ed25519.verify(b58decode(signature)!, other, rider.publicKey.toBytes()), false);
  assert.throws(() => signOffline(kitFor(pk()), kit.slots[0], unit, rider), /no es la dueña/);
  assert.equal(findUnit(kit, "Unidad 99"), null);
});

test("SMS body: PSJ <unidad normalizada> <k> <firma>, ONE SMS (<= 160), GSM-7 safe, sms: link", () => {
  const kit = kitFor();
  const { signature } = signOffline(kit, kit.slots[2], kit.units[0], rider);
  const body = smsBody("Unidad 14", 2, signature);
  assert.match(body, /^PSJ unidad 14 2 [1-9A-HJ-NP-Za-km-z]{86,88}$/);
  assert.ok(body.length <= SMS_MAX, `length ${body.length}`);
  assert.equal(isGsm7Safe(body), true);
  assert.deepEqual(parseSmsBody(body), { unit: "unidad 14", k: 2, signature });
  const worst = smsBody("a".repeat(32), 4, b58encode(new Uint8Array(64).fill(255)));
  assert.ok(worst.length <= SMS_MAX, `worst ${worst.length}`);
  assert.equal(smsHref("2525", "PSJ 14 1 x"), "sms:2525?body=PSJ%2014%201%20x");
  assert.equal(parseSmsBody("PSJ 14 1 0OIl"), null);
  assert.equal(parseSmsBody("hola"), null);
});

test("signed QR payload carries the owner; junk is refused", () => {
  const kit = kitFor();
  const { signature } = signOffline(kit, kit.slots[0], kit.units[0], rider);
  const q = qrPayload(kit.owner, "Unidad 14", 1, signature);
  assert.ok(q.startsWith(`PSJ1.${kit.owner}.unidad_14.1.`));
  assert.deepEqual(parseQrPayload(q), { owner: kit.owner, unit: "unidad 14", k: 1, signature });
  assert.equal(parseQrPayload(q.replace("PSJ1", "PSJ2")), null);
  assert.equal(parseQrPayload(q.replace(".1.", ".7.")), null, "k must be < 5");
  assert.equal(parseQrPayload("https://pasaje.app/pagar/14"), null);
});

test("base58 round trip incl. leading zeros", () => {
  for (const b of [new Uint8Array([0, 0, 1, 2]), new Uint8Array(64).fill(7), new Uint8Array(32)]) assert.deepEqual(b58decode(b58encode(b)), b);
  assert.equal(b58encode(rider.publicKey.toBytes()), rider.publicKey.toBase58());
  assert.equal(b58decode("0OIl"), null);
});

test("local cache: slots signed here disappear, a renewed slot (new value) or a new setup is usable again; count text", () => {
  const s = mem();
  const kit = kitFor();
  saveKit(s, kit);
  assert.equal(loadKit(s, kit.owner)!.slots.length, 3);
  markUsed(s, kit.owner, kit.slots[0]);
  markUsed(s, kit.owner, kit.slots[0]);
  assert.equal(usedSlots(s, kit.owner).length, 1);
  assert.deepEqual(availableSlots(kit, usedSlots(s, kit.owner)).map((x) => x.k), [1, 2]);
  const renewed = { ...kit, slots: kit.slots.map((x) => (x.k === 0 ? { ...x, value: pk() } : x)) };
  assert.deepEqual(availableSlots(renewed, usedSlots(s, kit.owner)).map((x) => x.k), [0, 1, 2]);
  saveKit(s, kitFor());
  assert.deepEqual(usedSlots(s, kit.owner), []);
  // an old-format kit (no treasury / driver tokens) is ignored: the rider prepares again
  s.setItem(`pasaje:offline-kit:${kit.owner}`, JSON.stringify({ ...kit, treasury: undefined }));
  assert.equal(loadKit(s, kit.owner), null);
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
