# agente-x402 — Pasaje's agent pays the SMS provider per message (HTTP 402, USDC)

**What it does.** When a rider sends a fare by SMS, the messaging provider charges the rider's phone saldo and then
bills Pasaje a commission for that message. Before, Pasaje only *wrote down* what it owed, in bolívares. Now the
provider asks for that commission over HTTP with status **402 Payment Required** (the x402 protocol), and Pasaje's
agent pays it automatically in USDC on Solana: machine to machine, one message at a time.

**How a payment goes.**
1. The agent sends `POST /x402/settle/<messageId>` to the provider.
2. The provider answers **402** with what it wants: the amount in USDC base units, the USDC mint, its own USDC
   account (`payTo`), and the memo `x402:<messageId>`.
3. The agent checks the request. It **refuses** if the amount is over its budget, the token is not our USDC, or the
   memo, decimals or fee payer do not match. Nothing is signed when it refuses.
4. The agent builds one Solana transaction with exactly two instructions: an SPL `TransferChecked` from its USDC
   account to `payTo`, and a Memo `x402:<messageId>`. It signs and sends the request again with the header
   `X-PAYMENT` (base64 JSON holding the signed transaction).
5. The provider verifies the transaction strictly, submits it, waits for confirmation, marks the commission as
   settled, and answers **200** with `X-PAYMENT-RESPONSE` (the transaction signature). The agent checks that the
   signature is the one it signed.
6. Asking to settle the same message again gets **409**. The same transaction can never be used twice.

**Use it.**
```js
import { payWithX402, settlePending } from './src/agent.mjs';
// payer: a @solana/web3.js Keypair (or { publicKey, secretKey }); connection: anything with getLatestBlockhash()
const r = await payWithX402('http://127.0.0.1:8792/x402/settle/agg-123', {
  connection, payer, usdcMint, maxUsdc: '0.05', network: 'solana-localnet',
});
// r.amount (base units), r.signature, r.response = { success, transaction, network, payer }

// settle every billed message that is still unpaid, once each, within a total budget
await settlePending({ billingUrl: 'http://127.0.0.1:8792/billing', billingHeaders: { authorization },
  settleUrl: 'http://127.0.0.1:8792', connection, payer, usdcMint, maxUsdc: '0.05', maxTotalUsdc: '1', network: 'solana-localnet' });
```

**Fee payer.** On the local chain the agent's own key pays the network fee. In production a facilitator or
Pasaje's relayer would pay it (the provider would send `extra.feePayer`). This agent refuses that case
(`UNSUPPORTED_FEE_PAYER`) instead of sending a half-signed transaction.

**No dependencies.** The Solana pieces (base58, the token-account address, TransferChecked, Memo, message
building, ed25519 signing) are written by hand with `node:crypto`, like `api/src` builds its SPL instructions. It
accepts real `@solana/web3.js` 1.98.4 `Keypair` and `Connection` objects, so the demo passes its own.

**Amount.** The provider converts its commission (bolívar cents) to USDC at `AGG_BS_PER_USDC` (default 1000 Bs =
1 USDC), rounded up: a 10,00 Bs commission = 0.01 USDC = 10 000 base units.

**Tests.** `npm test` (fake fetch and connection; the round trip runs against the real provider settler from
`sms-gateway/src/x402.mjs` with a fake chain). The real on-chain run is step 8 of `scripts/local-demo.sh`.

**Rules.** Devnet or local chain only, never mainnet, never real money. The agent never logs keys or transactions.
