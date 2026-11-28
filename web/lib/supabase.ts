// Supabase (cloud) for the page: public reads only (rate history, unit names) with the PUBLISHABLE key — RLS decides
// what anon can see. Money never depends on it: unset env = null client and the page works on the Pasaje API alone.
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

export function supabaseEnv(env: Record<string, string | undefined> = process.env): { url: string; key: string } | null {
  const url = (env.NEXT_PUBLIC_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const key = (env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "").trim();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key) return null;
  // A secret/service key must never reach the browser bundle.
  if (/^sb_secret_/.test(key) || /service_role/.test(key)) throw new Error("Supabase: solo la clave pública (publishable) va en la página");
  return { url, key };
}

let client: SupabaseClient | null | undefined;
/** Browser client, or null when Supabase is not configured. */
export function supabase(): SupabaseClient | null {
  if (client !== undefined) return client;
  const cfg = supabaseEnv({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
  client = cfg ? createBrowserClient(cfg.url, cfg.key) : null;
  return client;
}
