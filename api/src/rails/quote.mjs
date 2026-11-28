// Pack quote from the chain (Config.fare_bs_cents + RateFeed). Used by rails for display and order sizing; the program
// fixes the real price at credit/buy time (R2).
import { configPda, rateFeedPda, decodeAccount } from "../program-contract.mjs";
import { quotePack, PricingError } from "../pricing.mjs";
import { ApiError } from "../intents.mjs";

export async function chainQuote(reader, fares) {
  const [c, r] = await Promise.all([reader.getAccountData(configPda().toBase58()), reader.getAccountData(rateFeedPda().toBase58())]);
  if (!c || !r) throw new ApiError("NO_CONFIG", 503, "program config / rate feed not found on chain");
  const config = decodeAccount("Config", c), rate = decodeAccount("RateFeed", r);
  try { return { ...quotePack({ config, rate, fares, nowS: reader.nowS() }), mint: config.mint }; }
  catch (e) { if (e instanceof PricingError) throw new ApiError(e.code, 503, e.message); throw e; }
}
