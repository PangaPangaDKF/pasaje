// OPTIONAL LLM fallback (OpenAI-compatible /chat/completions), OFF unless LLM_BASE_URL + LLM_MODEL are set.
// Pattern from pago-local/asistente/llm.mjs: the LLM only CLASSIFIES into one of our intents; the reply is always the
// bot's fixed text. It never writes free text to the user, never sees secrets (checked before) or PII (redacted first).
import { readFileSync } from "node:fs";
import { redact } from "./redact.mjs";

/** {baseUrl, model, apiKey} or null (default: null = off). */
export function llmConfig(env = process.env) {
  if (!env.LLM_BASE_URL || !env.LLM_MODEL) return null;
  const keyFile = env.LLM_API_KEY_FILE;
  // The owner's DeepSeek key pays the LIVE restaurant bot: never read it.
  if (keyFile && /[\\/]\.config[\\/]deepseek/i.test(keyFile)) throw new Error("LLM_API_KEY_FILE apunta a ~/.config/deepseek: prohibido (es la key del bot del restaurante).");
  let apiKey = null;
  if (keyFile) {
    const raw = readFileSync(keyFile, "utf8").trim();
    const m = raw.match(/^\s*(?:export\s+)?\w*KEY\w*\s*=\s*["']?([^"'\s]+)/m);
    apiKey = m ? m[1] : raw.split(/\s+/)[0];
  }
  return { baseUrl: env.LLM_BASE_URL.replace(/\/+$/, ""), model: env.LLM_MODEL, apiKey };
}

/** Returns a classifier (text, intents[]) => intent|null. */
export function createLlmClassifier(cfg, fetchImpl = fetch) {
  return async function classify(text, intents) {
    const headers = { "Content-Type": "application/json" };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    const system = `Clasificas mensajes de usuarios de Pasaje (app venezolana para pagar el pasaje de la camioneta con Solana). ` +
      `Devuelve SOLO JSON {"intent": uno de ${JSON.stringify(intents)}}. Si dudas, "desconocido". No respondas al usuario.`;
    const res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
      method: "POST", headers, signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ model: cfg.model, temperature: 0, response_format: { type: "json_object" },
        messages: [{ role: "system", content: system }, { role: "user", content: redact(text).slice(0, 400) }] }),
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    const data = await res.json();
    const m = String(data?.choices?.[0]?.message?.content ?? "").match(/\{[\s\S]*\}/);
    if (!m) return null;
    let obj; try { obj = JSON.parse(m[0]); } catch { return null; }
    return intents.includes(obj?.intent) ? obj.intent : null;
  };
}
