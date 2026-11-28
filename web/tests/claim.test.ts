import test from "node:test";
import assert from "node:assert/strict";
import { showClaim, claimTitle, claimMessage } from "../lib/claim.ts";

const st = (claimed: boolean) => ({ claimed, kit: { usdc: "4,00", sol: 0.01, fares: 20 } });

test("showClaim: Solana wallet on a test network, not claimed yet", () => {
  assert.equal(showClaim({ faucet: "/psj/faucet", owner: "W", kind: "wallet", cluster: "devnet", status: st(false) }), true);
  assert.equal(showClaim({ faucet: "/psj/faucet", owner: "W", kind: "wallet", cluster: "devnet", status: st(true) }), false);
  assert.equal(showClaim({ faucet: "", owner: "W", kind: "wallet", cluster: "devnet", status: null }), false);
  assert.equal(showClaim({ faucet: "/f", owner: null, kind: null, cluster: "devnet", status: null }), false);
  assert.equal(showClaim({ faucet: "/f", owner: "0xabc", kind: "coco", cluster: "devnet", status: null }), false, "Coco is EVM");
  assert.equal(showClaim({ faucet: "/f", owner: "W", kind: "wallet", cluster: "mainnet-beta", status: null }), false);
});

test("claim copy is Spanish and carries the kit", () => {
  assert.match(claimTitle(st(false)), /4,00 USDC de prueba \(20 pasajes\)/);
  assert.equal(claimMessage({ ok: false, error: "ALREADY_CLAIMED", message: "Esta billetera ya reclamó su kit de prueba." }), "Esta billetera ya reclamó su kit de prueba.");
  assert.match(claimMessage({ ok: true }), /Listo/);
});

test("buy failure for missing USDC reads in plain Spanish", async () => {
  const { messageFor, PasajeError } = await import("../lib/errors.ts");
  const m = messageFor(new PasajeError("http", "SIMULATION_FAILED", 'simulation failed: {"InstructionError":[0,{"Custom":1}]}', 400));
  assert.match(m, /No tienes USDC suficientes/);
});
