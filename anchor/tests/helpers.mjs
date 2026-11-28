// Shared LiteSVM harness for the pasaje tests (no validator, no network).
// Pattern copied from pago-local/anchor/tests/helpers.mjs; instruction builders come from the
// real client (client/index.mjs) so the tests also prove the client's message bytes.
import { fileURLToPath } from "node:url";
import path from "node:path";
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import {
  Keypair, PublicKey, SystemProgram, Transaction, ComputeBudgetProgram, LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID, ACCOUNT_SIZE, MINT_SIZE, createInitializeAccount3Instruction,
  createInitializeMint2Instruction, createMintToInstruction,
} from "@solana/spl-token";
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import anchor from "@coral-xyz/anchor";
import * as C from "../client/index.mjs";

const { Program, AnchorProvider, BN } = anchor;
const here = path.dirname(fileURLToPath(import.meta.url));
const SO = path.join(here, "../target/deploy/pasaje.so");
export { C, BN, Keypair, PublicKey, LAMPORTS_PER_SOL };
export const PROGRAM_ID = C.PROGRAM_ID;

const dummyWallet = { publicKey: Keypair.generate().publicKey, signTransaction: async (t) => t, signAllTransactions: async (t) => t };
export const program = new Program(C.IDL, new AnchorProvider({}, dummyWallet, {}));
export const B = C.builders(program);
export const T0 = 1_800_000_000n; // fixed start time (2027-01-15)
export const USDC = 1_000_000n;   // 1 token in base units (6 decimals)
export const DAY = 86_400n;

/** EVM wallet with real personal_sign (keccak256 + secp256k1, r|s|v, v = 27/28). */
export function evmWallet(priv = secp256k1.utils.randomPrivateKey()) {
  const pub = secp256k1.getPublicKey(priv, false);
  const address = "0x" + Buffer.from(keccak_256(pub.subarray(1))).subarray(12).toString("hex");
  return {
    priv, address,
    /** personal_sign over raw message bytes that ALREADY include the Ethereum prefix. */
    signRaw(msgBytes) {
      const s = secp256k1.sign(keccak_256(msgBytes), priv);
      return Buffer.concat([Buffer.from(s.toCompactRawBytes()), Buffer.from([s.recovery + 27])]);
    },
    /** personal_sign(payload) as a wallet does it (adds the prefix). */
    personalSign(payload) { return this.signRaw(C.personalSignBytes(payload)); },
  };
}

export class Env {
  constructor() {
    this.svm = new LiteSVM();
    this.svm.addProgramFromFile(PROGRAM_ID, SO);
    this.setTime(T0);
    this.admin = this.wallet();
    this.rateAuth = this.wallet();
    this.cluster = "localnet";
  }
  /** Rewrites the ProgramData upgrade authority (LiteSVM loads the program with none). */
  setUpgradeAuthority(key) {
    const a = this.svm.getAccount(C.PROGRAM_DATA);
    const d = Buffer.from(a.data);
    d[12] = key ? 1 : 0;
    (key ? new PublicKey(key).toBuffer() : Buffer.alloc(32)).copy(d, 13);
    this.svm.setAccount(C.PROGRAM_DATA, { ...a, data: d });
  }
  wallet(sol = 100) {
    const kp = Keypair.generate();
    this.svm.airdrop(kp.publicKey, BigInt(sol * LAMPORTS_PER_SOL));
    return kp;
  }
  now() { return this.svm.getClock().unixTimestamp; }
  setTime(t) { const c = this.svm.getClock(); c.unixTimestamp = BigInt(t); this.svm.setClock(c); }
  warp(sec) { this.setTime(this.now() + BigInt(sec)); }

  /** Sends ixs (+ a compute-limit ix appended LAST so precompile indexes stay as built). */
  send(ixs, signers, { cu = 400_000 } = {}) {
    this.svm.expireBlockhash();
    const tx = new Transaction();
    tx.recentBlockhash = this.svm.latestBlockhash();
    tx.feePayer = signers[0].publicKey;
    tx.add(...ixs);
    if (cu) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: cu }));
    tx.sign(...signers);
    const r = this.svm.sendTransaction(tx);
    if (r instanceof FailedTransactionMetadata) return { ok: false, logs: r.meta().logs(), err: String(r.err()) };
    return { ok: true, logs: r.logs(), cu: r.computeUnitsConsumed() };
  }
  async run(ixPromises, signers, opts) { return this.send(await Promise.all([].concat(ixPromises)), signers, opts); }

  account(name, key) {
    const a = this.svm.getAccount(key);
    return a ? program.coder.accounts.decode(name[0].toLowerCase() + name.slice(1), Buffer.from(a.data)) : null;
  }
  config() { return this.account("Config", C.CONFIG); }
  pass(key) { return this.account("FarePass", key); }
  unit(name) { return this.account("Unit", C.unitPda(name)); }
  exists(key) { const a = this.svm.getAccount(key); return !!a && a.lamports > 0; }
  lamports(key) { const a = this.svm.getAccount(key); return a ? BigInt(a.lamports) : 0n; }
  bal(key) { return Buffer.from(this.svm.getAccount(key).data).readBigUInt64LE(64); }

  createMint(decimals = 6) {
    const kp = Keypair.generate();
    const rent = Number(this.svm.minimumBalanceForRentExemption(BigInt(MINT_SIZE)));
    const r = this.send([
      SystemProgram.createAccount({ fromPubkey: this.admin.publicKey, newAccountPubkey: kp.publicKey, lamports: rent, space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
      createInitializeMint2Instruction(kp.publicKey, decimals, this.admin.publicKey, null),
    ], [this.admin, kp]);
    if (!r.ok) throw new Error("mint: " + r.logs.join("\n"));
    return kp.publicKey;
  }
  tokenAccount(owner, mint = this.mint) {
    const kp = Keypair.generate();
    const rent = Number(this.svm.minimumBalanceForRentExemption(BigInt(ACCOUNT_SIZE)));
    const r = this.send([
      SystemProgram.createAccount({ fromPubkey: this.admin.publicKey, newAccountPubkey: kp.publicKey, lamports: rent, space: ACCOUNT_SIZE, programId: TOKEN_PROGRAM_ID }),
      createInitializeAccount3Instruction(kp.publicKey, mint, owner),
    ], [this.admin, kp]);
    if (!r.ok) throw new Error("token account: " + r.logs.join("\n"));
    return kp.publicKey;
  }
  mintTo(ta, amount) {
    expectOk(this.send([createMintToInstruction(this.mint, ta, this.admin.publicKey, BigInt(amount))], [this.admin]));
  }
  /** Wallet + funded token account. */
  user(amount = 0n) {
    const kp = this.wallet();
    const ta = this.tokenAccount(kp.publicKey);
    if (amount) this.mintTo(ta, amount);
    return { kp, ta };
  }

  /** Mint + treasury + init_config + rate. Default: 220.00 Bs, 1% fee, 250 Bs/USD -> 0.88 per fare. */
  async setup({ fareBsCents = 22_000, feeBps = 100, rateE4 = 2_500_000, maxRateAgeS = 3600, setRate = true } = {}) {
    this.mint = this.createMint(6);
    this.treasuryOwner = this.wallet();
    this.treasury = this.tokenAccount(this.treasuryOwner.publicKey);
    this.feeBps = feeBps;
    this.setUpgradeAuthority(this.admin.publicKey); // the deployer initialises
    expectOk(await this.run(B.initConfig(this.admin.publicKey, this.mint, this.treasury, {
      fareBsCents, feeBps, rateAuthority: this.rateAuth.publicKey, maxRateAgeS, cluster: this.cluster,
    }), [this.admin]));
    if (setRate) expectOk(await this.setRate(rateE4));
    return this;
  }
  setRate(rateE4, signer = this.rateAuth) { return this.run(B.setRate(signer.publicKey, rateE4), [signer]); }
  /** Moves the clock past the min rate interval and arms the admin override, then sets the rate. */
  async forceRate(rateE4) {
    this.warp(60);
    expectOk(await this.run(B.allowRateJump(this.admin.publicKey), [this.admin]));
    return this.setRate(rateE4);
  }

  /** Driver wallet + payout account + registered unit (approved by `approver`, default the admin). */
  async driverUnit(name = "Unidad 14", route = "Petare - Chacao", approver = this.admin) {
    const d = this.user();
    expectOk(await this.run(B.registerUnit(d.kp.publicKey, d.ta, name, route, approver.publicKey), [d.kp, approver]));
    return { ...d, name };
  }
  buy(payer, kind, owner, fares) { return this.run(B.buyPack(payer.kp.publicKey, payer.ta, kind, owner, fares), [payer.kp]); }
  pay(owner, unit, fares, ref = "r") {
    return this.run(B.payFare(owner.kp.publicKey, unit.name, unit.ta, this.treasury, fares, ref), [owner.kp]);
  }
  /** pay_fare_evm signed by `signer` over `signed` overrides (defaults = submitted values). */
  async payEvm(relayer, evm, unit, { fares, nonce, expiry, signer = evm, signed = {}, driverToken = unit.ta }) {
    const pass = C.farePassPda(C.KIND_EVM, evm.address);
    const msg = C.evmFareMessage({
      cluster: signed.cluster ?? this.cluster, pass, unit: C.unitPda(signed.unitName ?? unit.name),
      fares: signed.fares ?? fares, nonce: signed.nonce ?? nonce, expiry: signed.expiry ?? expiry,
    });
    const signature = signer.signRaw(msg);
    const ixs = await B.payFareEvmIxs(relayer.publicKey, evm.address, unit.name, driverToken, this.treasury, { cluster: this.cluster, fares, nonce, expiry, signature });
    // the precompile carries the message the signer actually signed
    ixs[0] = C.secp256k1Ix({ ethAddress: signer.address, signature, message: msg, ixIndex: 0 });
    return { ixs, msg, signature };
  }
  /** Sum of every pass backing must equal the vault and config.total_backing. */
  vault() { return this.bal(C.VAULT); }
}

/** Anchor events decoded from "Program data:" log lines. */
export function events(logs) {
  const out = [];
  for (const l of logs) {
    const m = l.match(/^Program data: (.+)$/);
    if (!m) continue;
    const e = program.coder.events.decode(m[1]);
    if (e) out.push(e);
  }
  return out;
}

/** Asserts a failed tx and that the logs name `code` (anchor error name or runtime text). */
export function expectFail(r, code) {
  if (r.ok) throw new Error(`expected failure ${code}, tx succeeded`);
  const text = r.logs.join("\n") + "\n" + r.err;
  if (code && !text.includes(code)) throw new Error(`expected ${code}, got:\n${text}`);
}
export function expectOk(r) {
  if (!r.ok) throw new Error("tx failed: " + r.err + "\n" + r.logs.join("\n"));
}
