// Rail a) direct Solana wallet: unsigned buy_pack tx; the buyer signs, the relayer pays the fee (or the buyer if no relayer).
import { web3, KIND, buyPackIx, ataOf } from "../program-contract.mjs";
import { ApiError } from "../intents.mjs";
import { validateOrderInput } from "./index.mjs";
import { chainQuote } from "./quote.mjs";

export function solanaDirectRail({ reader, relayer }) {
  return {
    id: "solana-direct", label: `Billetera Solana (USDC ${process.env.CLUSTER === "localnet" ? "red local" : "devnet"})`,
    status: () => ({ enabled: true, mode: relayer.status().enabled ? "relayer pays fee" : "buyer pays fee (missing RELAYER_URL)" }),
    async order(input) {
      const { owner, kind, fares } = validateOrderInput(input);
      if (kind !== KIND.SOLANA) throw new ApiError("BAD_KIND", 400, "solana-direct needs a Solana owner; Coco owners use coco-usdc");
      const q = await chainQuote(reader, fares);
      const fp = relayer.status().enabled ? await relayer.feePayer() : null;
      const payer = new web3.PublicKey(fp ?? owner);
      const msg = new web3.TransactionMessage({
        payerKey: payer, recentBlockhash: await reader.latestBlockhash(),
        instructions: [buyPackIx({ payer: owner, payerToken: ataOf(owner, q.mint), kind: KIND.SOLANA, owner, fares })],
      }).compileToV0Message();
      return { rail: "solana-direct", owner, fares, quote: q, fee_payer: payer.toBase58(),
        tx: Buffer.from(new web3.VersionedTransaction(msg).serialize()).toString("base64"),
        next: fp ? "sign, then POST /pay/submit {tx}" : "sign and send it yourself (you pay the SOL fee)" };
    },
  };
}
