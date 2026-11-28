// Server-Sent Events hub: one channel per unit (base58 unit PDA). The driver page keeps an EventSource open.
export function sseHub({ heartbeatMs = 15_000 } = {}) {
  const subs = new Map(); // unit -> Set(res)
  const timer = setInterval(() => { for (const set of subs.values()) for (const res of set) res.write(": ping\n\n"); }, heartbeatMs);
  timer.unref();
  return {
    subscribe(unit, req, res) {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "access-control-allow-origin": "*", "x-accel-buffering": "no" });
      res.write(`event: hello\ndata: ${JSON.stringify({ unit })}\n\n`);
      if (!subs.has(unit)) subs.set(unit, new Set());
      subs.get(unit).add(res);
      req.on("close", () => { subs.get(unit)?.delete(res); if (!subs.get(unit)?.size) subs.delete(unit); });
    },
    publish(unit, event, payload) {
      const set = subs.get(unit);
      if (!set) return 0;
      const frame = `id: ${payload.key}\nevent: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
      for (const res of set) res.write(frame);
      return set.size;
    },
    count: (unit) => subs.get(unit)?.size ?? 0,
    close() { clearInterval(timer); for (const set of subs.values()) for (const res of set) res.end(); subs.clear(); },
  };
}
