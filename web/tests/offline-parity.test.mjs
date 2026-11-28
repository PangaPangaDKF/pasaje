// BYTE PARITY: the phone (web/lib/offline.ts) and the server (api/src/offline-builder.mjs, the source of truth) must
// produce the IDENTICAL offline-fare message, SMS body and QR payload for the same inputs; otherwise the rider's
// offline signature would never verify on the server. Many random inputs + the server verifies the phone's signature.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Keypair } from "@solana/web3.js";
import * as WEB from "../lib/offline.ts";

// The api module's bare imports (@solana/web3.js, @noble/*) resolve from api/node_modules. In a checkout where api/
// has no node_modules (e.g. a web-only lane worktree), fall back to web/node_modules ONLY after the normal lookup
// failed, so with api deps installed nothing changes.
const API_DIR = new URL("../../api/", import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      const bare = !specifier.startsWith(".") && !specifier.startsWith("/") && !specifier.includes(":");
      if (err?.code === "ERR_MODULE_NOT_FOUND" && bare && context.parentURL?.startsWith(API_DIR)) {
        return nextResolve(specifier, { ...context, parentURL: import.meta.url });
      }
      throw err;
    }
  },
});
const API = await import("../../api/src/offline-builder.mjs");

const pk = () => Keypair.generate().publicKey.toBase58();
const UNITS = ["Unidad 14", "  UNIDAD   14 ", "14", "ruta-este 3", "a".repeat(32), "Petare 2"];

test("offline fare message: web bytes == api bytes for 200 random inputs (incl. unit spellings)", () => {
  for (let i = 0; i < 200; i++) {
    const input = { relayer: pk(), rider: pk(), nonceAccount: pk(), nonceValue: pk(), unitName: UNITS[i % UNITS.length], driverToken: pk(), treasury: pk() };
    const web = WEB.buildOfflineMessage(input);
    const api = API.buildOfflineFare(input).bytes;
    assert.deepEqual(Buffer.from(web), Buffer.from(api), `input #${i}`);
    assert.deepEqual(Buffer.from(WEB.offlineFareRef(input.nonceAccount, input.nonceValue)), Buffer.from(API.offlineFareRef(input.nonceAccount, input.nonceValue)));
  }
  // explicit program id too
  const input = { programId: API.DEFAULT_PROGRAM_ID, relayer: pk(), rider: pk(), nonceAccount: pk(), nonceValue: pk(), unitName: "Unidad 14", driverToken: pk(), treasury: pk() };
  assert.deepEqual(Buffer.from(WEB.buildOfflineMessage(input)), Buffer.from(API.buildOfflineFare(input).bytes));
});

test("phone signs from the cached kit -> the server's verifyOffline accepts it; SMS body + QR payload strings are identical", () => {
  const rider = Keypair.generate();
  const kit = {
    owner: rider.publicKey.toBase58(), program: API.DEFAULT_PROGRAM_ID, relayer: pk(), treasury: pk(),
    slots: [0, 1, 2].map((k) => ({ k, address: pk(), value: pk() })),
    units: [{ name: "Unidad 14", route: "Petare–Chacao", driver_token: pk() }],
  };
  for (const slot of kit.slots) {
    const unit = WEB.findUnit(kit, "unidad 14");
    const { message, signature } = WEB.signOffline(kit, slot, unit, rider);
    const server = API.buildOfflineFare({ relayer: kit.relayer, rider: kit.owner, nonceAccount: slot.address, nonceValue: slot.value, unitName: "Unidad 14", driverToken: unit.driver_token, treasury: kit.treasury }).bytes;
    assert.deepEqual(Buffer.from(message), Buffer.from(server));
    assert.equal(API.verifyOffline(server, signature, kit.owner), true);
    assert.equal(signature, API.signOffline(server, rider.secretKey), "ed25519 is deterministic: same signature both sides");
    assert.equal(WEB.smsBody(unit.name, slot.k, signature), API.smsBody({ unitName: unit.name, k: slot.k, signature }));
    const q = WEB.qrPayload(kit.owner, unit.name, slot.k, signature);
    assert.equal(q, API.qrPayload({ rider: kit.owner, unitName: unit.name, k: slot.k, signature }));
    assert.deepEqual(WEB.parseQrPayload(q), API.parseQrPayload(q));
  }
});

test("DELEGATE mode (external wallet): web bytes == api bytes for 100 random inputs; SMS / QR / parse identical; server verifies the delegate", () => {
  for (let i = 0; i < 100; i++) {
    const input = { relayer: pk(), rider: pk(), nonceAccount: pk(), nonceValue: pk(), unitName: UNITS[i % UNITS.length], driverToken: pk(), treasury: pk(), mode: "delegate", delegate: pk() };
    assert.deepEqual(Buffer.from(WEB.buildOfflineMessage(input)), Buffer.from(API.buildOfflineFare(input).bytes), `input #${i}`);
    // explicit owner mode == the original (no mode) bytes on both sides
    const own = { ...input, mode: "owner", delegate: undefined };
    assert.deepEqual(Buffer.from(WEB.buildOfflineMessage(own)), Buffer.from(API.buildOfflineFare(own).bytes));
  }
  const owner = pk();
  const delegate = Keypair.generate();
  const kit = {
    owner, program: API.DEFAULT_PROGRAM_ID, relayer: pk(), treasury: pk(), mode: "delegate", delegate: delegate.publicKey.toBase58(),
    slots: [0, 4].map((k) => ({ k, address: pk(), value: pk() })), units: [{ name: "Unidad 14", driver_token: pk() }],
  };
  for (const slot of kit.slots) {
    const unit = WEB.findUnit(kit, "Unidad 14");
    const { message, signature } = WEB.signOffline(kit, slot, unit, delegate);
    const server = API.buildOfflineFare({ relayer: kit.relayer, rider: owner, nonceAccount: slot.address, nonceValue: slot.value, unitName: "Unidad 14", driverToken: unit.driver_token, treasury: kit.treasury, mode: "delegate", delegate: kit.delegate }).bytes;
    assert.deepEqual(Buffer.from(message), Buffer.from(server));
    assert.equal(API.verifyOffline(server, signature, kit.delegate), true);
    const sms = WEB.smsBody(unit.name, slot.k, signature, "delegate");
    assert.equal(sms, API.smsBody({ unitName: unit.name, k: slot.k, signature, mode: "delegate" }));
    assert.ok(sms.length <= WEB.SMS_MAX);
    assert.deepEqual(WEB.parseSmsBody(sms), { unit: "unidad 14", k: slot.k, signature, mode: "delegate" });
    const q = WEB.qrPayload(owner, unit.name, slot.k, signature, "delegate");
    assert.equal(q, API.qrPayload({ rider: owner, unitName: unit.name, k: slot.k, signature, mode: "delegate" }));
    assert.deepEqual(WEB.parseQrPayload(q), API.parseQrPayload(q));
    assert.equal(WEB.parseQrPayload(q).mode, "delegate");
  }
});

test("setup challenge string and unit normalisation match the server", () => {
  const owner = pk();
  assert.equal(WEB.setupMessage(owner, 1764300000), API.setupMessage(owner, 1764300000));
  for (const u of UNITS) assert.equal(WEB.normalizeUnit(u), API.normalizeUnit(u));
  for (const bad of ["Únidad 14", "14 ", "", "a".repeat(33)]) {
    assert.throws(() => WEB.normalizeUnit(bad));
    assert.throws(() => API.normalizeUnit(bad));
  }
});
