// Driver alert by Telegram bot (pattern: restaurante/n8n/build.mjs "Telegram admins" send tail; not retried, the store
// already dedupes). Token read from a FILE (TELEGRAM_TOKEN_FILE, mode 600), never from argv/logs. Chat: TELEGRAM_CHAT_ID
// (one group for the demo) or TELEGRAM_UNIT_CHATS (JSON file {"<unit pda>": chat_id}).
import { existsSync, readFileSync } from "node:fs";

export function telegramChannel({ tokenFile = process.env.TELEGRAM_TOKEN_FILE, chatId = process.env.TELEGRAM_CHAT_ID, unitChatsFile = process.env.TELEGRAM_UNIT_CHATS, fetchImpl = globalThis.fetch, token = null } = {}) {
  const tok = token ?? (tokenFile && existsSync(tokenFile) ? readFileSync(tokenFile, "utf8").trim() : null);
  const unitChats = unitChatsFile && existsSync(unitChatsFile) ? JSON.parse(readFileSync(unitChatsFile, "utf8")) : {};
  const chatFor = (unit) => unitChats[unit] ?? chatId ?? null;
  return {
    id: "telegram",
    status() {
      if (!tok) return { enabled: false, reason: "disabled: missing TELEGRAM_TOKEN_FILE (bot token file)" };
      if (!chatId && !Object.keys(unitChats).length) return { enabled: false, reason: "disabled: missing TELEGRAM_CHAT_ID or TELEGRAM_UNIT_CHATS" };
      return { enabled: true };
    },
    async notify(p) {
      const chat = chatFor(p.unit);
      if (!tok || !chat) return { skipped: "no chat for this unit" };
      const r = await fetchImpl(`https://api.telegram.org/bot${tok}/sendMessage`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text: p.text, disable_web_page_preview: true }),
      });
      if (!r.ok) throw new Error(`telegram ${r.status}`); // the URL holds the token: never put it in the error
      return { ok: true };
    },
  };
}
