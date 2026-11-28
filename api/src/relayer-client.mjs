// Hand-off to the fee-payer relayer (pago-local/relayer pattern: POST /relay {tx}, GET /health -> {relayer}).
// The pasaje relayer schemas (pay_fare, pay_fare_evm, buy_pack allowlist) belong to the relayer lane.
export function httpRelayer({ url = process.env.RELAYER_URL, fetchImpl = globalThis.fetch, adminToken = process.env.RELAYER_ADMIN_TOKEN || "" } = {}) {
  let pubkey = process.env.RELAYER_PUBKEY || null;
  return {
    status: () => (url ? { enabled: true, url } : { enabled: false, reason: "disabled: missing RELAYER_URL" }),
    async feePayer() {
      if (!url) return null;
      if (!pubkey) {
        const r = await fetchImpl(`${url.replace(/\/$/, "")}/health`);
        pubkey = (await r.json()).relayer ?? null;
      }
      return pubkey;
    },
    /** clientIp: the rider's IP (from the API request) so the relayer limits/bans per rider, sent only with the token. */
    async relay(txBase64, clientIp = null) {
      if (!url) throw Object.assign(new Error("disabled: missing RELAYER_URL"), { code: "RELAYER_DISABLED", status: 503 });
      const headers = { "content-type": "application/json" };
      if (clientIp && adminToken) { headers["x-relayer-token"] = adminToken; headers["x-pasaje-client"] = clientIp; }
      const r = await fetchImpl(`${url.replace(/\/$/, "")}/relay`, {
        method: "POST", headers, body: JSON.stringify({ tx: txBase64 }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(body.message || `relayer ${r.status}`), { code: body.error || "RELAY_FAILED", status: r.status >= 500 ? 502 : r.status });
      return body;
    },
    /** Offline slots (durable nonces, authority = relayer). Needs RELAYER_ADMIN_TOKEN (shared with the relayer). */
    async nonceSetup(owner, k) {
      if (!url) throw Object.assign(new Error("disabled: missing RELAYER_URL"), { code: "RELAYER_DISABLED", status: 503 });
      const r = await fetchImpl(`${url.replace(/\/$/, "")}/nonce/setup`, {
        method: "POST", headers: { "content-type": "application/json", "x-relayer-token": adminToken }, body: JSON.stringify({ owner, k }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(body.message || `relayer ${r.status}`), { code: body.error || "RELAY_FAILED", status: r.status >= 500 ? 502 : r.status });
      return body;
    },
    async nonceSlots(owner) {
      if (!url) throw Object.assign(new Error("disabled: missing RELAYER_URL"), { code: "RELAYER_DISABLED", status: 503 });
      const r = await fetchImpl(`${url.replace(/\/$/, "")}/nonce/${owner}`);
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(body.message || `relayer ${r.status}`), { code: body.error || "RELAY_FAILED", status: 502 });
      return body.slots ?? [];
    },
  };
}
