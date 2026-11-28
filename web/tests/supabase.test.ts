import test from "node:test";
import assert from "node:assert/strict";
import { supabaseEnv } from "../lib/supabase.ts";

test("supabase env: missing or malformed config = null (page works without the cloud)", () => {
  assert.equal(supabaseEnv({}), null);
  assert.equal(supabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: "http://evil.example", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" }), null);
  assert.equal(supabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" }), null);
});

test("supabase env: valid publishable config is normalised", () => {
  assert.deepEqual(supabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co/", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: " sb_publishable_x " }), {
    url: "https://abc.supabase.co",
    key: "sb_publishable_x",
  });
});

test("supabase env: a secret key is refused in the browser", () => {
  assert.throws(() => supabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_secret_x" }));
});
