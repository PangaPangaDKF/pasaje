// Small FAQ knowledge base: soporte/kb/*.md, one entry per "## question" section, BM25-lite retrieval over the
// normalised Spanish words (title words count double). Facts live only in the markdown; this file never adds any.

import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { words } from "./normalize.mjs";

export const KB_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "kb");

const STOP = new Set(("a al como con cual cuales cuando de del donde el ella ellos en es esa ese eso esta este esto ha hay la las le les lo " +
  "los me mi mis muy no nos o para pero por porque puedo puede que se si sin sobre son su sus te ti tu tus un una uno unos unas y ya yo " +
  "hace hacer tengo tiene tienes tenes quiero algo alguien bien mas otra otro pasa pasaje pasajes").split(" "));
// "pasaje(s)" appears in almost every entry, so it carries no signal.

const stem = (w) => (w.length > 5 && w.endsWith("es") ? w.slice(0, -2) : w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w);
export const terms = (text) => words(text).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

/** Parse markdown files into entries {id, file, title, text}. */
export function parseMarkdown(file, md) {
  const out = [];
  let cur = null;
  for (const line of md.split(/\r?\n/)) {
    const h = /^##\s+(.+)$/.exec(line);
    if (h) { if (cur) out.push(cur); cur = { file, title: h[1].trim(), lines: [] }; continue; }
    if (cur && !/^#\s/.test(line)) cur.lines.push(line);
  }
  if (cur) out.push(cur);
  return out.map((e, i) => ({ id: `${file.replace(/\.md$/, "")}#${i + 1}`, file, title: e.title, text: e.lines.join("\n").trim() }))
    .filter((e) => e.text);
}

export function createKb(entries, { k1 = 1.2, b = 0.75 } = {}) {
  const docs = entries.map((e) => {
    const tf = new Map();
    const add = (t, w) => tf.set(t, (tf.get(t) || 0) + w);
    for (const t of terms(e.title)) add(t, 2);
    for (const t of terms(e.text)) add(t, 1);
    const len = [...tf.values()].reduce((a, c) => a + c, 0);
    return { ...e, tf, len };
  });
  const N = docs.length || 1;
  const avg = docs.reduce((a, d) => a + d.len, 0) / N || 1;
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const idf = (t) => Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));

  /** Ranked entries with score and how many query terms matched. */
  function search(query, { limit = 3 } = {}) {
    const q = [...new Set(terms(query))];
    if (!q.length) return [];
    return docs.map((d) => {
      let score = 0, hits = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        hits++;
        score += idf(t) * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avg)));
      }
      return { id: d.id, file: d.file, title: d.title, text: d.text, score, hits, coverage: hits / q.length };
    }).filter((r) => r.score > 0).sort((x, y) => y.score - x.score).slice(0, limit);
  }

  /** The single confident answer, or null (then the caller hands off: never a guess). */
  function best(query, { minScore = 2.5, minCoverage = 0.5 } = {}) {
    const [top, second] = search(query, { limit: 2 });
    if (!top || top.score < minScore || top.coverage < minCoverage) return null;
    if (second && second.score > top.score * 0.95 && top.hits < 2) return null; // a tie on one word is not confidence
    return top;
  }

  return { entries: docs.map(({ tf, len, ...e }) => e), search, best };
}

export function loadKb(dir = KB_DIR) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  return createKb(files.flatMap((f) => parseMarkdown(f, readFileSync(join(dir, f), "utf8"))));
}
