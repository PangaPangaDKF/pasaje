// Relayer key: ~/.config/pasaje/relayer-keypair.json (mode 600, generated if absent).
// The secret is never printed, logged or returned by any endpoint.
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { Keypair } from "@solana/web3.js";

export const DEFAULT_KEY_PATH = path.join(homedir(), ".config", "pasaje", "relayer-keypair.json");

export function loadOrCreateKeypair(file = process.env.RELAYER_KEYPAIR || DEFAULT_KEY_PATH) {
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const kp = Keypair.generate();
    writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600, flag: "wx" });
    return { keypair: kp, created: true, file };
  }
  const mode = statSync(file).mode & 0o777;
  if (mode & 0o077) chmodSync(file, 0o600); // tighten a key that is readable by others
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
  return { keypair: kp, created: false, file };
}
