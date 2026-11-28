// Audit 2026-11-28 (ALTA): the API forwards the rider's IP to the relayer so limits/bans are per rider.
import test from "node:test";
import assert from "node:assert/strict";
import { clientIp } from "../server.mjs";
import { httpRelayer } from "../src/relayer-client.mjs";

const req = (headers, remote = "127.0.0.1") => ({ headers, socket: { remoteAddress: remote } });

test("clientIp: leftmost x-forwarded-for (set by Vercel), then cf-connecting-ip, then socket; malformed ignored", () => {
  assert.equal(clientIp(req({ "x-forwarded-for": "190.202.1.7, 76.76.21.1, 127.0.0.1" })), "190.202.1.7");
  assert.equal(clientIp(req({ "x-forwarded-for": "::ffff:10.0.0.9" })), "10.0.0.9");
  assert.equal(clientIp(req({ "x-forwarded-for": "evil<script>", "cf-connecting-ip": "200.1.1.1" })), "200.1.1.1");
  assert.equal(clientIp(req({}, "::ffff:127.0.0.1")), "127.0.0.1");
});

test("httpRelayer.relay: sends the client IP only together with the admin token", async () => {
  const calls = [];
  const fetchImpl = async (u, o) => { calls.push(o.headers); return { ok: true, json: async () => ({ signature: "s" }) }; };
  await httpRelayer({ url: "http://r", adminToken: "tok", fetchImpl }).relay("AA==", "190.202.1.7");
  await httpRelayer({ url: "http://r", adminToken: "", fetchImpl }).relay("AA==", "190.202.1.7");
  await httpRelayer({ url: "http://r", adminToken: "tok", fetchImpl }).relay("AA==");
  assert.equal(calls[0]["x-pasaje-client"], "190.202.1.7");
  assert.equal(calls[0]["x-relayer-token"], "tok");
  assert.equal(calls[1]["x-pasaje-client"], undefined, "no token configured: no client header");
  assert.equal(calls[2]["x-pasaje-client"], undefined);
});
