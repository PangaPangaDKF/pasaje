// R2: price_per_fare = ceil(fare_bs / BCV rate) in USDC base units (6 decimals); refuse a stale rate.
// fare_bs_cents (220 Bs -> 22000) and bs_per_usd_e4 (40 Bs/USD -> 400000): ceil(22000 * 10^8 / 400000) = 5_500_000 (5,50 USDC).
export class PricingError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

/** Same formula as lib.rs fare_price: ceil(cents * 10^(decimals+2) / rate_e4). */
export function pricePerFare({ fareBsCents, bsPerUsdE4, decimals = 6 }) {
  const f = BigInt(fareBsCents), r = BigInt(bsPerUsdE4);
  if (f <= 0n || r <= 0n) throw new PricingError("BAD_RATE", "fare or rate is zero");
  return (f * 10n ** BigInt(Number(decimals) + 2) + r - 1n) / r;
}

export function quotePack({ config, rate, fares, nowS }) {
  // lib.rs add_fares: rate.updated_at > 0 && now - updated_at <= config.max_rate_age_s
  if (BigInt(rate.updated_at) <= 0n || BigInt(nowS) - BigInt(rate.updated_at) > BigInt(config.max_rate_age_s)) throw new PricingError("RATE_STALE", "la tasa BCV está vieja; no se vende hasta que se actualice");
  const ppf = pricePerFare({ fareBsCents: config.fare_bs_cents, bsPerUsdE4: rate.bs_per_usd_e4, decimals: config.mint_decimals });
  return { fares, price_per_fare: ppf.toString(), total_units: (ppf * BigInt(fares)).toString(), usdc: formatUsdc(ppf * BigInt(fares)), fare_bs: formatBs(config.fare_bs_cents) };
}

/** Venezuelan formatting: 1.234,56 */
export function formatBs(cents) {
  const c = BigInt(cents);
  const ent = (c / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${ent},${(c % 100n).toString().padStart(2, "0")}`;
}
export function formatUsdc(units) {
  const u = BigInt(units);
  return `${(u / 1_000_000n).toString()},${(u % 1_000_000n).toString().padStart(6, "0").slice(0, 2)}`;
}
