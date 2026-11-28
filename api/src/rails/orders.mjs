// In-memory order book shared by the off-chain rails (orders expire after ORDER_TTL_S; credits are what persist).
import { randomBytes } from "node:crypto";
import { ORDER_TTL_S } from "./index.mjs";

export function orderBook({ nowS = () => Math.floor(Date.now() / 1000), ttlS = ORDER_TTL_S, max = 10_000 } = {}) {
  const orders = new Map();
  const sweep = () => { const t = nowS(); for (const [k, o] of orders) if (o.status === "open" && o.expires_at < t) o.status = "expired"; };
  return {
    create(fields) {
      sweep();
      if (orders.size >= max) for (const [k, o] of orders) if (o.status !== "open") orders.delete(k);
      if (orders.size >= max) throw Object.assign(new Error("too many open orders"), { code: "BUSY", status: 503 });
      const id = randomBytes(8).toString("hex");
      const o = { id, status: "open", created_at: nowS(), expires_at: nowS() + ttlS, ...fields };
      orders.set(id, o);
      return o;
    },
    get(id) { sweep(); return orders.get(id) ?? null; },
    open() { sweep(); return [...orders.values()].filter((o) => o.status === "open"); },
  };
}
