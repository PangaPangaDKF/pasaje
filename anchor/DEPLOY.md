# pasaje — devnet deploy (PENDING: not enough SOL)

Checked 2026-11-27: wallet `~/.config/solana/id.json` has **0.567 SOL** on devnet.

| Item | SOL |
|---|---|
| Program data rent for `pasaje.so` (430 944 B; `solana rent 430989`) | 2.190 |
| Deploy tx fees + buffer write txs (~430 txs) | ~0.01 |
| `init_config` (Config + RateFeed + vault) + gas pool + treasury ATA | ~0.01 |
| Required reserve left after deploy | 0.30 |
| **Total needed** | **≈ 2.51 SOL** → top up **≥ 2.0 SOL** more |

(The CLI first writes a buffer of the same size; its lamports become the program data, so the peak is ~2.2 SOL, not double.)

## Commands (from `anchor/`)

```bash
solana balance --url devnet                      # need >= 2.51
cargo build-sbf --tools-version v1.53
solana program deploy target/deploy/pasaje.so \
  --program-id target/deploy/pasaje-keypair.json --url devnet
# program id: 27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn (keypair is git-ignored; never commit it)
npm run client:sync
node scripts/devnet-init.mjs 250.0000            # <- today's BCV Bs per USD
```

`devnet-init.mjs` creates Config (mint = devnet USDC `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`, fare 220.00 Bs,
fee 1 %, rate authority = the wallet, max rate age 26 h, treasury = the wallet's USDC ATA), sets the rate, creates the gas
pool (cap 0.05 SOL/day) and prints every address + explorer links. Then: `set_rail_operators`, `set_relayers`,
`fund_gas_pool` with the relayer / operator keys of the services lane.

If the buffer write fails midway: `solana program show --buffers --url devnet` and
`solana program close <BUFFER> --url devnet` to recover the SOL.
