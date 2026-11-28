// Thin client of the Pasaje API (offline coordinator + fare balance). PASAJE_API_URL, e.g. http://127.0.0.1:8790.
export function createApiClient({ url = process.env.PASAJE_API_URL || null, fetchImpl = globalThis.fetch } = {}) {
  const base = url ? url.replace(/\/$/, '') : null;
  async function call(method, path, body) {
    if (!base) throw Object.assign(new Error('API_UNAVAILABLE'), { code: 'API_UNAVAILABLE' });
    const r = await fetchImpl(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(out.error || `API_${r.status}`), { code: out.error || `API_${r.status}`, status: r.status, detail: out.message });
    return out;
  }
  return {
    configured: !!base,
    redeem: ({ owner, unit, k, signature, mode }) => call('POST', '/offline/redeem', { owner, unit, k, signature, channel: 'sms', ...(mode ? { mode } : {}) }),
    pass: (owner) => call('GET', `/pass/${encodeURIComponent(owner)}`),
  };
}
