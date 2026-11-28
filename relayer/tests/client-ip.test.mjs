// Audit 2026-11-28 (ALTA): every rider reached the relayer as 127.0.0.1 through the API, so 5 bad txs banned ALL riders
// for 15 min. Now the API forwards the rider IP in x-pasaje-client, trusted ONLY with the shared admin token.
import test from "node:test";
import assert from "node:assert/strict";
import { makeServer } from "../server.mjs";

async function post(base, headers) {
  const r = await fetch(`${base}/relay`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ tx: "AA==" }) });
  return r.json();
}

test("relayer: per-rider key from x-pasaje-client only with the right admin token", async () => {
  const seen = [];
  const fake = { relay: async (_tx, ip) => { seen.push(ip); return { signature: "sig" }; }, health: async () => ({ ok: true }) };
  const srv = makeServer(fake, { adminToken: "s3cret-token" }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    await post(base, { "x-relayer-token": "s3cret-token", "x-pasaje-client": "190.202.1.7" });
    await post(base, { "x-pasaje-client": "190.202.1.7" });                                   // no token: ignored
    await post(base, { "x-relayer-token": "wrong", "x-pasaje-client": "190.202.1.7" });       // bad token: ignored
    await post(base, { "x-relayer-token": "s3cret-token", "x-pasaje-client": "1.2.3.4; rm" }); // malformed: ignored
    assert.equal(seen[0], "c:190.202.1.7");
    for (const ip of seen.slice(1)) assert.match(ip, /127\.0\.0\.1$/);
  } finally { srv.close(); }
});

test("relayer: without an admin token configured, x-pasaje-client is never trusted", async () => {
  const seen = [];
  const fake = { relay: async (_tx, ip) => { seen.push(ip); return { signature: "sig" }; }, health: async () => ({ ok: true }) };
  const srv = makeServer(fake, { adminToken: "" }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  try {
    await post(`http://127.0.0.1:${srv.address().port}`, { "x-relayer-token": "", "x-pasaje-client": "8.8.8.8" });
    assert.match(seen[0], /127\.0\.0\.1$/);
  } finally { srv.close(); }
});
