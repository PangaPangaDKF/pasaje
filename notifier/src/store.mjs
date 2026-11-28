// Idempotent event store keyed by `${signature}:${index}`; JSONL under ~/.local/share/pasaje/ (git-ignored, outside the repo).
import { existsSync, mkdirSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";

export function eventStore({ file = null, maxMemory = 50_000 } = {}) {
  const byKey = new Map();
  if (file && existsSync(file)) for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { const r = JSON.parse(line); byKey.set(r.key, r); } catch { /* torn last line */ }
  }
  return {
    has: (key) => byKey.has(key),
    /** true when new (and persisted), false when already seen. */
    add(rec) {
      if (byKey.has(rec.key)) return false;
      byKey.set(rec.key, rec);
      if (byKey.size > maxMemory) byKey.delete(byKey.keys().next().value);
      if (file) { mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); appendFileSync(file, `${JSON.stringify(rec)}\n`, { mode: 0o600 }); }
      return true;
    },
    recent: (filter = () => true, limit = 50) => [...byKey.values()].filter(filter).slice(-limit).reverse(),
    size: () => byKey.size,
  };
}
