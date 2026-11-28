// Coco Wallet push for drivers (Coco skill notifications: predefined definition, opt-in by the wallet, server-to-server
// send with idempotencyKey). NEEDS A COCO ACCOUNT: the definition `pasaje_recibido` is created with the Coco MCP tool
// create_notification, which writes COCO_GATEWAY_URL / COCO_GATEWAY_TOKEN (server-only). Copy (Spanish, voseo, short):
//   title "Pasaje recibido 🚌"   body "{{unidad}} · {{pasajes}} · {{monto}} USDC · {{hora}}"   path "/chofer"
// Drivers who never enabled notifications come back as skipped NOT_SUBSCRIBED (no custom consent UI, by design).
// COCO_DRIVER_ADDRESSES: JSON file {"<unit pda>": "0x<driver Coco address>"}.
import { existsSync, readFileSync } from "node:fs";

export const COCO_NOTIFICATION_KEY = "pasaje_recibido";

export function cocoChannel({ gatewayUrl = process.env.COCO_GATEWAY_URL, token = process.env.COCO_GATEWAY_TOKEN, slug = process.env.COCO_SLUG || "pasaje",
  addressesFile = process.env.COCO_DRIVER_ADDRESSES, addresses = null, fetchImpl = globalThis.fetch } = {}) {
  const map = addresses ?? (addressesFile && existsSync(addressesFile) ? JSON.parse(readFileSync(addressesFile, "utf8")) : {});
  return {
    id: "coco",
    status() {
      if (!gatewayUrl || !token) return { enabled: false, reason: "disabled: needs Coco account (missing COCO_GATEWAY_URL/COCO_GATEWAY_TOKEN from create_notification)" };
      if (!Object.keys(map).length) return { enabled: false, reason: "disabled: missing COCO_DRIVER_ADDRESSES (unit -> driver 0x address)" };
      return { enabled: true, key: COCO_NOTIFICATION_KEY };
    },
    async notify(p) {
      const address = map[p.unit];
      if (!gatewayUrl || !token || !address) return { skipped: "no Coco address for this unit" };
      const r = await fetchImpl(`${gatewayUrl.replace(/\/$/, "")}/notifications/send`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ slug, key: COCO_NOTIFICATION_KEY, to: [{ address }],
          params: { unidad: p.unit_name, pasajes: p.fares_text, monto: p.amount_usdc, hora: p.hora }, idempotencyKey: `fare:${p.key}` }),
      });
      if (!r.ok) throw new Error(`coco gateway ${r.status}`);
      return { ok: true, ...(await r.json().catch(() => ({}))) };
    },
  };
}
