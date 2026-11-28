//! Pasaje — bus fares for Venezuela on Solana.
//!
//! A rider holds N fares in a `FarePass`. The pass owner is EITHER a Solana pubkey (kind 0, signs
//! normally) OR a 20-byte EVM address (kind 1, a Coco Wallet owner EOA): EVM owners authorise with
//! an Ethereum `personal_sign` that the Secp256k1 precompile verifies in the same transaction
//! ("Coco signs, Solana verifies"); a relayer submits and pays the fee.
//!
//! Money flow: packs are bought (any signer) or credited by an allowlisted rail operator, always
//! with the backing USDC moved into ONE program vault in the same instruction. Paying a fare moves
//! its value from the vault to the unit driver's token account (minus `fee_bps` to the treasury).
//! A backend SMS delegate may pay fares for a pass within a per-day cap the owner set.
//!
//! Reused from pago_local (reviewed, F1-F11): RateFeed + staleness check, GasPool (relayer list,
//! daily cap that resets only on a strictly newer day, rent floor), instructions-sysvar precompile
//! reader pattern, checked math, error style.
use anchor_lang::prelude::*;
use solana_sha256_hasher::hash;
use anchor_lang::solana_program::instruction::{get_stack_height, TRANSACTION_LEVEL_STACK_HEIGHT};
use anchor_lang::solana_program::sysvar::instructions::{
    load_current_index_checked, load_instruction_at_checked,
};
use anchor_lang::system_program;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn");

pub const SECP256K1_PROGRAM_ID: Pubkey = pubkey!("KeccakSecp256k11111111111111111111111111111");
/// Domain tag of every EVM-signed message.
pub const MSG_TAG: &str = "PASAJE v1";
pub const ETH_PREFIX: &[u8] = b"\x19Ethereum Signed Message:\n";
pub const KIND_SOLANA: u8 = 0;
pub const KIND_EVM: u8 = 1;
pub const DAY_S: i64 = 86_400;
pub const BPS: u64 = 10_000;
pub const MAX_FEE_BPS: u16 = 1_000;
pub const MAX_RAIL_OPERATORS: usize = 8;
pub const MAX_RELAYERS: usize = 5;
/// Max fares in one payment (a rider pays for at most a few companions).
pub const MAX_FARES_PER_TX: u8 = 5;
/// Max fares in one pack purchase / credit.
pub const MAX_FARES_PER_PACK: u32 = 1_000;
/// Max fares per day an SMS delegate may be allowed.
pub const MAX_SMS_FARES_PER_DAY: u32 = 20;
pub const MAX_NAME_LEN: usize = 32;
pub const MAX_ROUTE_LEN: usize = 48;
/// Max allowlisted unit registrars (bus cooperatives) besides the admin.
pub const MAX_UNIT_REGISTRARS: usize = 8;
/// Cluster tag bound into every EVM-signed message ("devnet", "localnet", "mainnet-beta"...).
pub const MAX_CLUSTER_LEN: usize = 16;
/// Max change of the rate per update without an admin override (25 %).
pub const MAX_RATE_JUMP_BPS: u64 = 2_500;
/// Min seconds between two rate updates.
pub const MIN_RATE_INTERVAL_S: i64 = 60;
/// Recent SMS fare_refs kept per pass for retry de-duplication.
pub const SMS_REF_RING: usize = 4;

#[program]
pub mod pasaje {
    use super::*;

    // ───────────────────────────── admin / config ─────────────────────────────

    /// Creates Config, RateFeed and the program vault (token account owned by the Config PDA).
    pub fn init_config(
        ctx: Context<InitConfig>,
        fare_bs_cents: u64,
        fee_bps: u16,
        rate_authority: Pubkey,
        max_rate_age_s: i64,
        cluster: String,
    ) -> Result<()> {
        require!(fare_bs_cents > 0 && max_rate_age_s > 0, PasajeError::InvalidParam);
        require!(fee_bps <= MAX_FEE_BPS, PasajeError::FeeTooHigh);
        check_cluster(&cluster)?;
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.mint = ctx.accounts.mint.key();
        c.mint_decimals = ctx.accounts.mint.decimals;
        c.fare_bs_cents = fare_bs_cents;
        c.rate_authority = rate_authority;
        c.max_rate_age_s = max_rate_age_s;
        c.fee_bps = fee_bps;
        c.treasury = ctx.accounts.treasury.key();
        c.rail_operators = Vec::new();
        c.bump = ctx.bumps.config;
        c.vault_bump = ctx.bumps.vault;
        c.unit_registrars = Vec::new();
        c.pending_admin = Pubkey::default();
        c.cluster = cluster;
        ctx.accounts.rate_feed.bump = ctx.bumps.rate_feed;
        emit!(ConfigUpdated { fare_bs_cents, fee_bps, max_rate_age_s, treasury: c.treasury });
        Ok(())
    }

    /// Admin updates the fare (Bs cents), the fee, the max rate age and the treasury account.
    pub fn update_config(ctx: Context<UpdateConfig>, fare_bs_cents: u64, fee_bps: u16, max_rate_age_s: i64) -> Result<()> {
        require!(fare_bs_cents > 0 && max_rate_age_s > 0, PasajeError::InvalidParam);
        require!(fee_bps <= MAX_FEE_BPS, PasajeError::FeeTooHigh);
        let c = &mut ctx.accounts.config;
        c.fare_bs_cents = fare_bs_cents;
        c.fee_bps = fee_bps;
        c.max_rate_age_s = max_rate_age_s;
        c.treasury = ctx.accounts.treasury.key();
        emit!(ConfigUpdated { fare_bs_cents, fee_bps, max_rate_age_s, treasury: c.treasury });
        Ok(())
    }

    /// Admin replaces the rail operators allowlist (Coco deposit adapter, Bs ramp, bridge...).
    pub fn set_rail_operators(ctx: Context<UpdateConfigNoTreasury>, operators: Vec<Pubkey>) -> Result<()> {
        require!(operators.len() <= MAX_RAIL_OPERATORS, PasajeError::InvalidParam);
        ctx.accounts.config.rail_operators = operators.clone();
        emit!(RailOperatorsSet { operators });
        Ok(())
    }

    /// Rate authority publishes the BCV rate: bolivares per 1 USD, scaled by 10^4.
    /// After the first rate: at least MIN_RATE_INTERVAL_S between updates, and a change of at most
    /// +-25 % unless the admin armed a one-shot override (`allow_rate_jump`).
    pub fn set_rate(ctx: Context<SetRate>, bs_per_usd_e4: u64, source_hash: [u8; 32]) -> Result<()> {
        require!(bs_per_usd_e4 > 0, PasajeError::InvalidParam);
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.rate_feed;
        if r.updated_at > 0 {
            require!(now.saturating_sub(r.updated_at) >= MIN_RATE_INTERVAL_S, PasajeError::RateTooSoon);
            if r.jump_allowed {
                r.jump_allowed = false;
            } else {
                let old = r.bs_per_usd_e4 as u128;
                let new = bs_per_usd_e4 as u128;
                let diff = if new > old { new - old } else { old - new };
                // diff / old <= 25 %  <=>  diff * BPS <= old * MAX_RATE_JUMP_BPS
                require!(diff * BPS as u128 <= old * MAX_RATE_JUMP_BPS as u128, PasajeError::RateJumpTooLarge);
            }
        }
        r.bs_per_usd_e4 = bs_per_usd_e4;
        r.updated_at = now;
        r.source_hash = source_hash;
        emit!(RateUpdated { bs_per_usd_e4, source_hash, updated_at: now });
        Ok(())
    }

    /// Admin arms a one-shot override: the next set_rate may move more than 25 %.
    pub fn allow_rate_jump(ctx: Context<AdminRate>) -> Result<()> {
        ctx.accounts.rate_feed.jump_allowed = true;
        emit!(RateJumpAllowed { admin: ctx.accounts.admin.key() });
        Ok(())
    }

    /// Admin rotates the rate authority (lost or compromised oracle key).
    pub fn set_rate_authority(ctx: Context<UpdateConfigNoTreasury>, rate_authority: Pubkey) -> Result<()> {
        require!(rate_authority != Pubkey::default(), PasajeError::InvalidParam);
        ctx.accounts.config.rate_authority = rate_authority;
        emit!(RateAuthoritySet { rate_authority });
        Ok(())
    }

    /// Admin proposes a new admin (two-step: the new admin must accept). Default key cancels.
    pub fn transfer_admin(ctx: Context<UpdateConfigNoTreasury>, new_admin: Pubkey) -> Result<()> {
        ctx.accounts.config.pending_admin = new_admin;
        emit!(AdminProposed { pending_admin: new_admin });
        Ok(())
    }

    /// The proposed admin accepts and becomes the admin.
    pub fn accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.new_admin.key();
        c.pending_admin = Pubkey::default();
        emit!(AdminChanged { admin: c.admin });
        Ok(())
    }

    /// Admin replaces the unit registrars allowlist (bus cooperatives that approve units).
    pub fn set_unit_registrars(ctx: Context<UpdateConfigNoTreasury>, registrars: Vec<Pubkey>) -> Result<()> {
        require!(registrars.len() <= MAX_UNIT_REGISTRARS, PasajeError::InvalidParam);
        ctx.accounts.config.unit_registrars = registrars.clone();
        emit!(UnitRegistrarsSet { registrars });
        Ok(())
    }

    // ───────────────────────────── units (drivers) ─────────────────────────────

    /// A driver registers a bus unit, co-signed by the admin or an allowlisted unit registrar
    /// (anti-squatting). PDA = ["unit", sha256(normalized name)]; the client passes that hash and
    /// the program recomputes it (strict ASCII charset, trim, collapse spaces, lowercase).
    pub fn register_unit(ctx: Context<RegisterUnit>, name_hash: [u8; 32], name: String, route: String) -> Result<()> {
        let approver = ctx.accounts.approver.key();
        let c = &ctx.accounts.config;
        require!(approver == c.admin || c.unit_registrars.contains(&approver), PasajeError::NotUnitRegistrar);
        require!(!name.is_empty() && name.len() <= MAX_NAME_LEN, PasajeError::InvalidName);
        require!(route.len() <= MAX_ROUTE_LEN && !route.bytes().any(|b| b < 0x20 || b == 0x7f), PasajeError::InvalidName);
        let norm = normalize_name(&name)?;
        require!(!norm.is_empty(), PasajeError::InvalidName);
        require!(hash(&norm).to_bytes() == name_hash, PasajeError::NameHashMismatch);
        let u = &mut ctx.accounts.unit;
        u.driver = ctx.accounts.driver.key();
        u.driver_token = ctx.accounts.driver_token.key();
        u.name_hash = name_hash;
        u.name = name;
        u.route = route;
        u.active = true;
        u.fares_collected = 0;
        u.bump = ctx.bumps.unit;
        emit!(UnitRegistered { unit: u.key(), driver: u.driver, driver_token: u.driver_token, name: u.name.clone(), route: u.route.clone(), approver });
        Ok(())
    }

    /// Admin reassigns a unit (squatted, sold, driver changed): new driver + payout, active flag.
    pub fn reassign_unit(ctx: Context<ReassignUnit>, active: bool) -> Result<()> {
        let u = &mut ctx.accounts.unit;
        u.driver = ctx.accounts.new_driver.key();
        u.driver_token = ctx.accounts.driver_token.key();
        u.active = active;
        emit!(UnitReassigned { unit: u.key(), driver: u.driver, driver_token: u.driver_token, active });
        Ok(())
    }

    pub fn set_unit_active(ctx: Context<DriverUnit>, active: bool) -> Result<()> {
        let u = &mut ctx.accounts.unit;
        u.active = active;
        emit!(UnitActiveSet { unit: u.key(), active });
        Ok(())
    }

    /// Driver changes the token account that receives its fares.
    pub fn update_unit_payout(ctx: Context<UpdateUnitPayout>) -> Result<()> {
        let u = &mut ctx.accounts.unit;
        u.driver_token = ctx.accounts.driver_token.key();
        emit!(UnitPayoutUpdated { unit: u.key(), driver_token: u.driver_token });
        Ok(())
    }

    // ───────────────────────────── packs (fares in) ─────────────────────────────

    /// Any Solana signer buys `fares` for a pass (its own or a gift). Price per fare is fixed
    /// now from the BCV rate: ceil(fare_bs / rate) in token units; a stale rate is refused.
    pub fn buy_pack(ctx: Context<BuyPack>, kind: u8, owner: [u8; 32], fares: u32) -> Result<()> {
        let a = ctx.accounts;
        let (amount, price, rate) = add_fares(&mut a.config, &a.rate_feed, &mut a.pass, kind, owner, fares, ctx.bumps.pass)?;
        transfer_in(&a.token_program, &a.payer_token, &a.vault, &a.payer, amount)?;
        emit!(PackBought { pass: a.pass.key(), payer: a.payer.key(), kind, owner, fares, price_per_fare: price, amount, rate_e4: rate });
        Ok(())
    }

    /// An allowlisted rail operator credits fares, moving the backing USDC from ITS OWN token
    /// account in this same instruction (no unbacked credit). `rail_ref` = off-chain reference.
    pub fn credit_pack(ctx: Context<CreditPack>, kind: u8, owner: [u8; 32], fares: u32, rail_ref: [u8; 32]) -> Result<()> {
        let a = ctx.accounts;
        require!(a.config.rail_operators.contains(&a.operator.key()), PasajeError::NotRailOperator);
        require!(rail_ref != [0u8; 32], PasajeError::InvalidParam);
        // idempotency: `receipt` = ["rail_ref", operator, rail_ref] is `init`, so a retried
        // deposit with the same reference fails (account already in use) and credits nothing.
        a.receipt.bump = ctx.bumps.receipt;
        let (amount, price, rate) = add_fares(&mut a.config, &a.rate_feed, &mut a.pass, kind, owner, fares, ctx.bumps.pass)?;
        transfer_in(&a.token_program, &a.operator_token, &a.vault, &a.operator, amount)?;
        emit!(PackCredited {
            pass: a.pass.key(), operator: a.operator.key(), kind, owner, fares, price_per_fare: price, amount, rate_e4: rate, rail_ref,
        });
        Ok(())
    }

    // ───────────────────────────── paying fares (fares out) ─────────────────────────────

    /// Kind-0 pass: the owner signs.
    pub fn pay_fare(ctx: Context<PayFare>, fares: u8, fare_ref: [u8; 16]) -> Result<()> {
        let a = ctx.accounts;
        pay_core(&mut a.config, &mut a.pass, &mut a.unit, &a.vault, &a.driver_token, &a.treasury, &a.token_program, fares, fare_ref)
    }

    /// Kind-1 (EVM) pass: needs a Secp256k1 precompile instruction RIGHT BEFORE this one that
    /// verified a personal_sign by the pass EVM address over
    /// "PASAJE v1|<cluster>|<program>|<pass>|<unit>|<fares>|<nonce>|<expiry>". Anyone may submit.
    pub fn pay_fare_evm(ctx: Context<PayFareEvm>, fares: u8, nonce: u64, expiry: i64) -> Result<()> {
        let a = ctx.accounts;
        let payload = format!("{}|{}|{}|{}|{}|{}|{}|{}", MSG_TAG, a.config.cluster, crate::ID, a.pass.key(), a.unit.key(), fares, nonce, expiry);
        verify_evm_action(&a.instructions, &mut a.pass, payload.as_bytes(), nonce, expiry)?;
        let mut fare_ref = [0u8; 16];
        fare_ref[..8].copy_from_slice(&nonce.to_le_bytes());
        pay_core(&mut a.config, &mut a.pass, &mut a.unit, &a.vault, &a.driver_token, &a.treasury, &a.token_program, fares, fare_ref)
    }

    /// The pass's SMS delegate (backend) pays fares within the per-day cap.
    pub fn sms_pay_fare(ctx: Context<SmsPayFare>, fares: u8, fare_ref: [u8; 16]) -> Result<()> {
        let a = ctx.accounts;
        let p = &mut a.pass;
        require!(p.sms_delegate != Pubkey::default() && p.sms_delegate == a.delegate.key(), PasajeError::NotSmsDelegate);
        // idempotency: a retried SMS fare (same fare_ref) among the last SMS_REF_RING is refused
        require!(fare_ref != [0u8; 16], PasajeError::InvalidParam);
        require!(!p.sms_recent_refs.contains(&fare_ref), PasajeError::DuplicateFareRef);
        let slot = p.sms_ref_cursor as usize % SMS_REF_RING;
        p.sms_recent_refs[slot] = fare_ref;
        p.sms_ref_cursor = ((slot + 1) % SMS_REF_RING) as u8;
        let today = Clock::get()?.unix_timestamp / DAY_S;
        // only a strictly newer day resets the cap (a clock step back cannot reset it)
        if today > p.sms_day_index {
            p.sms_day_index = today;
            p.sms_used_today = 0;
        }
        let used = p.sms_used_today.checked_add(fares as u32).ok_or(PasajeError::MathOverflow)?;
        require!(used <= p.sms_max_per_day, PasajeError::OverSmsDailyCap);
        p.sms_used_today = used;
        pay_core(&mut a.config, &mut a.pass, &mut a.unit, &a.vault, &a.driver_token, &a.treasury, &a.token_program, fares, fare_ref)
    }

    // ───────────────────────────── SMS delegate ─────────────────────────────

    /// Kind-0 owner sets the backend SMS delegate and its per-day fare cap.
    pub fn set_sms_delegate(ctx: Context<OwnerPass>, delegate: Pubkey, max_fares_per_day: u32) -> Result<()> {
        set_delegate(&mut ctx.accounts.pass, delegate, max_fares_per_day)
    }

    /// Kind-1 owner sets the delegate with a personal_sign over
    /// "PASAJE v1|<cluster>|<program>|<pass>|SMS|<delegate>|<max_fares_per_day>|<nonce>|<expiry>".
    /// Delegate = the all-zero key revokes (max must then be 0).
    pub fn set_sms_delegate_evm(ctx: Context<EvmPass>, delegate: Pubkey, max_fares_per_day: u32, nonce: u64, expiry: i64) -> Result<()> {
        let a = ctx.accounts;
        let payload = format!("{}|{}|{}|{}|SMS|{}|{}|{}|{}", MSG_TAG, a.config.cluster, crate::ID, a.pass.key(), delegate, max_fares_per_day, nonce, expiry);
        verify_evm_action(&a.instructions, &mut a.pass, payload.as_bytes(), nonce, expiry)?;
        if delegate == Pubkey::default() {
            require!(max_fares_per_day == 0, PasajeError::InvalidParam);
            return revoke(&mut a.pass);
        }
        set_delegate(&mut a.pass, delegate, max_fares_per_day)
    }

    /// Kind-0 owner, or the delegate itself, revokes the SMS delegate.
    pub fn revoke_sms_delegate(ctx: Context<RevokeSms>) -> Result<()> {
        let p = &ctx.accounts.pass;
        let s = ctx.accounts.signer.key();
        let is_owner = p.kind == KIND_SOLANA && p.owner == s.to_bytes();
        let is_delegate = p.sms_delegate != Pubkey::default() && p.sms_delegate == s;
        require!(is_owner || is_delegate, PasajeError::Unauthorized);
        revoke(&mut ctx.accounts.pass)
    }

    // ───────────────────────────── gas pool (copied from pago_local) ─────────────────────────────

    pub fn init_gas_pool(ctx: Context<InitGasPool>, daily_cap_lamports: u64) -> Result<()> {
        require!(daily_cap_lamports > 0, PasajeError::InvalidParam);
        let g = &mut ctx.accounts.gas_pool;
        g.daily_cap_lamports = daily_cap_lamports;
        g.spent_today = 0;
        g.day_index = Clock::get()?.unix_timestamp / DAY_S;
        g.relayers = Vec::new();
        g.bump = ctx.bumps.gas_pool;
        emit!(RelayersSet { relayers: Vec::new(), daily_cap_lamports });
        Ok(())
    }

    pub fn set_relayers(ctx: Context<AdminGasPool>, relayers: Vec<Pubkey>, daily_cap_lamports: u64) -> Result<()> {
        require!(relayers.len() <= MAX_RELAYERS && daily_cap_lamports > 0, PasajeError::InvalidParam);
        let g = &mut ctx.accounts.gas_pool;
        g.relayers = relayers.clone();
        g.daily_cap_lamports = daily_cap_lamports;
        emit!(RelayersSet { relayers, daily_cap_lamports });
        Ok(())
    }

    pub fn fund_gas_pool(ctx: Context<FundGasPool>, lamports: u64) -> Result<()> {
        require!(lamports > 0, PasajeError::InvalidParam);
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.funder.to_account_info(),
                    to: ctx.accounts.gas_pool.to_account_info(),
                },
            ),
            lamports,
        )?;
        emit!(GasFunded { funder: ctx.accounts.funder.key(), lamports });
        Ok(())
    }

    /// A whitelisted relayer (the fee payer wallet; a PDA cannot pay fees) tops itself up.
    pub fn refill_relayer(ctx: Context<RefillRelayer>, lamports: u64) -> Result<()> {
        require!(lamports > 0, PasajeError::InvalidParam);
        let relayer = ctx.accounts.relayer.key();
        let now = Clock::get()?.unix_timestamp;
        let g = &mut ctx.accounts.gas_pool;
        require!(g.relayers.contains(&relayer), PasajeError::NotRelayer);
        let today = now / DAY_S;
        if today > g.day_index {
            g.day_index = today;
            g.spent_today = 0;
        }
        let spent = g.spent_today.checked_add(lamports).ok_or(PasajeError::MathOverflow)?;
        require!(spent <= g.daily_cap_lamports, PasajeError::OverDailyCap);
        g.spent_today = spent;
        let pool_info = g.to_account_info();
        let min = Rent::get()?.minimum_balance(pool_info.data_len());
        let available = pool_info.lamports().checked_sub(min).ok_or(PasajeError::MathOverflow)?;
        require!(lamports <= available, PasajeError::PoolEmpty);
        **pool_info.try_borrow_mut_lamports()? -= lamports;
        let relayer_info = ctx.accounts.relayer.to_account_info();
        let credited = relayer_info.lamports().checked_add(lamports).ok_or(PasajeError::MathOverflow)?;
        **relayer_info.try_borrow_mut_lamports()? = credited;
        emit!(GasRefilled { relayer, lamports, spent_today: spent });
        Ok(())
    }
}

// ───────────────────────────── helpers ─────────────────────────────

/// Unit name normalisation used for the PDA hash. Strict charset: ASCII letters, digits, space
/// and hyphen ONLY (anything else, e.g. tabs, control chars, accents, zero-width or homoglyph
/// code points, is refused); trim, collapse runs of spaces into one, ASCII lowercase.
pub fn normalize_name(name: &str) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(name.len());
    let mut space = false;
    for b in name.bytes() {
        require!(b.is_ascii_alphanumeric() || b == b' ' || b == b'-', PasajeError::InvalidName);
        if b == b' ' {
            space = !out.is_empty();
            continue;
        }
        if space {
            out.push(b' ');
            space = false;
        }
        out.push(b.to_ascii_lowercase());
    }
    Ok(out)
}

/// Cluster tag: 1..=16 chars of [a-z0-9-].
fn check_cluster(cluster: &str) -> Result<()> {
    require!(
        !cluster.is_empty()
            && cluster.len() <= MAX_CLUSTER_LEN
            && cluster.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'),
        PasajeError::InvalidCluster
    );
    Ok(())
}

/// Seed bytes of a pass owner: 32 bytes for a Solana key, the 20-byte address for EVM.
/// (Different seed lengths, so the two kinds can never collide on one PDA.)
pub fn owner_seed(kind: u8, owner: &[u8; 32]) -> &[u8] {
    if kind == KIND_EVM {
        &owner[12..]
    } else {
        &owner[..]
    }
}

fn check_owner(kind: u8, owner: &[u8; 32]) -> Result<()> {
    match kind {
        KIND_SOLANA => require!(*owner != [0u8; 32], PasajeError::InvalidOwner),
        KIND_EVM => require!(owner[..12] == [0u8; 12] && owner[12..] != [0u8; 20], PasajeError::InvalidOwner),
        _ => return err!(PasajeError::InvalidOwner),
    }
    Ok(())
}

/// Prices `fares` at the current rate and books them on the pass. Returns (amount, price, rate).
/// Accounting: the pass keeps its exact token `backing`; fares bought at different prices are
/// mixed by value (see `pay_core`), so vault == sum(pass.backing) always holds.
#[allow(clippy::too_many_arguments)]
fn add_fares(
    config: &mut Account<Config>,
    rate: &Account<RateFeed>,
    pass: &mut Account<FarePass>,
    kind: u8,
    owner: [u8; 32],
    fares: u32,
    bump: u8,
) -> Result<(u64, u64, u64)> {
    require!(fares > 0 && fares <= MAX_FARES_PER_PACK, PasajeError::InvalidFareCount);
    check_owner(kind, &owner)?;
    let now = Clock::get()?.unix_timestamp;
    require!(rate.updated_at > 0 && now.saturating_sub(rate.updated_at) <= config.max_rate_age_s, PasajeError::StaleRate);
    let price = fare_price(config.fare_bs_cents, config.mint_decimals, rate.bs_per_usd_e4)?;
    let amount = price.checked_mul(fares as u64).ok_or(PasajeError::MathOverflow)?;
    if pass.owner == [0u8; 32] {
        pass.kind = kind;
        pass.owner = owner;
        pass.bump = bump;
    }
    require!(pass.kind == kind && pass.owner == owner, PasajeError::InvalidOwner);
    pass.fares_remaining = pass.fares_remaining.checked_add(fares as u64).ok_or(PasajeError::MathOverflow)?;
    pass.backing = pass.backing.checked_add(amount).ok_or(PasajeError::MathOverflow)?;
    pass.price_per_fare = price;
    config.total_backing = config.total_backing.checked_add(amount).ok_or(PasajeError::MathOverflow)?;
    config.total_fares_sold = config.total_fares_sold.checked_add(fares as u64).ok_or(PasajeError::MathOverflow)?;
    Ok((amount, price, rate.bs_per_usd_e4))
}

/// ceil(fare_bs / (bs per usd)) in token units: ceil(cents * 10^(decimals+2) / rate_e4).
pub fn fare_price(fare_bs_cents: u64, decimals: u8, rate_e4: u64) -> Result<u64> {
    require!(rate_e4 > 0, PasajeError::StaleRate);
    let scale = 10u128.checked_pow(decimals as u32 + 2).ok_or(PasajeError::MathOverflow)?;
    let num = (fare_bs_cents as u128).checked_mul(scale).ok_or(PasajeError::MathOverflow)?;
    let price = num.checked_add(rate_e4 as u128 - 1).ok_or(PasajeError::MathOverflow)? / rate_e4 as u128;
    let price = u64::try_from(price).map_err(|_| PasajeError::MathOverflow)?;
    require!(price > 0, PasajeError::InvalidParam);
    Ok(price)
}

fn transfer_in<'info>(
    token_program: &Program<'info, Token>,
    from: &Account<'info, TokenAccount>,
    vault: &Account<'info, TokenAccount>,
    authority: &Signer<'info>,
    amount: u64,
) -> Result<()> {
    token::transfer(
        CpiContext::new(
            token_program.to_account_info(),
            Transfer { from: from.to_account_info(), to: vault.to_account_info(), authority: authority.to_account_info() },
        ),
        amount,
    )
}

/// Shared fare payment (kind 0, EVM and SMS paths; also the extension point for gifted fares).
/// Value of `fares` = backing * fares / fares_remaining (floor); the last fares take the exact
/// remainder, so nothing is ever stranded. Driver gets value - fee, treasury gets the fee.
#[allow(clippy::too_many_arguments)]
fn pay_core<'info>(
    config: &mut Account<'info, Config>,
    pass: &mut Account<'info, FarePass>,
    unit: &mut Account<'info, Unit>,
    vault: &Account<'info, TokenAccount>,
    driver_token: &Account<'info, TokenAccount>,
    treasury: &Account<'info, TokenAccount>,
    token_program: &Program<'info, Token>,
    fares: u8,
    fare_ref: [u8; 16],
) -> Result<()> {
    require!(unit.active, PasajeError::UnitInactive);
    require!(fares > 0 && fares <= MAX_FARES_PER_TX, PasajeError::InvalidFareCount);
    let n = fares as u64;
    require!(n <= pass.fares_remaining, PasajeError::NotEnoughFares);
    let amount = if n == pass.fares_remaining {
        pass.backing
    } else {
        let v = (pass.backing as u128).checked_mul(n as u128).ok_or(PasajeError::MathOverflow)? / pass.fares_remaining as u128;
        u64::try_from(v).map_err(|_| PasajeError::MathOverflow)?
    };
    let fee = u64::try_from((amount as u128).checked_mul(config.fee_bps as u128).ok_or(PasajeError::MathOverflow)? / BPS as u128)
        .map_err(|_| PasajeError::MathOverflow)?;
    let driver_amount = amount.checked_sub(fee).ok_or(PasajeError::MathOverflow)?;
    let seeds: &[&[u8]] = &[b"config", &[config.bump]];
    for (to, value) in [(driver_token, driver_amount), (treasury, fee)] {
        if value > 0 {
            token::transfer(
                CpiContext::new_with_signer(
                    token_program.to_account_info(),
                    Transfer { from: vault.to_account_info(), to: to.to_account_info(), authority: config.to_account_info() },
                    &[seeds],
                ),
                value,
            )?;
        }
    }
    pass.fares_remaining -= n;
    pass.backing = pass.backing.checked_sub(amount).ok_or(PasajeError::MathOverflow)?;
    pass.rides_total = pass.rides_total.checked_add(n).ok_or(PasajeError::MathOverflow)?;
    unit.fares_collected = unit.fares_collected.checked_add(n).ok_or(PasajeError::MathOverflow)?;
    config.total_backing = config.total_backing.checked_sub(amount).ok_or(PasajeError::MathOverflow)?;
    config.total_fees = config.total_fees.checked_add(fee).ok_or(PasajeError::MathOverflow)?;
    config.total_fares_paid = config.total_fares_paid.checked_add(n).ok_or(PasajeError::MathOverflow)?;
    emit!(FarePaid {
        unit: unit.key(),
        driver: unit.driver,
        pass: pass.key(),
        fares,
        amount,
        driver_amount,
        fee,
        fares_remaining: pass.fares_remaining,
        fare_ref,
    });
    Ok(())
}

fn set_delegate(pass: &mut Account<FarePass>, delegate: Pubkey, max_fares_per_day: u32) -> Result<()> {
    require!(delegate != Pubkey::default(), PasajeError::InvalidParam);
    require!(max_fares_per_day > 0 && max_fares_per_day <= MAX_SMS_FARES_PER_DAY, PasajeError::InvalidParam);
    // used_today/day_index are kept: changing the delegate the same day does not reset the cap
    pass.sms_delegate = delegate;
    pass.sms_max_per_day = max_fares_per_day;
    emit!(SmsDelegateSet { pass: pass.key(), delegate, max_fares_per_day });
    Ok(())
}

fn revoke(pass: &mut Account<FarePass>) -> Result<()> {
    pass.sms_delegate = Pubkey::default();
    pass.sms_max_per_day = 0;
    emit!(SmsDelegateRevoked { pass: pass.key() });
    Ok(())
}

/// Verifies an EVM-authorised action on a kind-1 pass: the precompile instruction right before
/// this one proved a personal_sign by the pass address over exactly `payload` (with the Ethereum
/// prefix); then checks expiry and the sequential nonce, and consumes the nonce.
fn verify_evm_action(ix_sysvar: &AccountInfo, pass: &mut Account<FarePass>, payload: &[u8], nonce: u64, expiry: i64) -> Result<()> {
    require!(pass.kind == KIND_EVM, PasajeError::WrongPassKind);
    let (eth, signed) = read_secp256k1_ix(ix_sysvar)?;
    require!(eth[..] == pass.owner[12..], PasajeError::WrongEvmSigner);
    let len = payload.len().to_string();
    let mut expected = Vec::with_capacity(ETH_PREFIX.len() + len.len() + payload.len());
    expected.extend_from_slice(ETH_PREFIX);
    expected.extend_from_slice(len.as_bytes());
    expected.extend_from_slice(payload);
    require!(signed == expected, PasajeError::EvmMessageMismatch);
    require!(Clock::get()?.unix_timestamp <= expiry, PasajeError::SignatureExpired);
    require!(nonce == pass.nonce, PasajeError::BadNonce);
    pass.nonce = pass.nonce.checked_add(1).ok_or(PasajeError::MathOverflow)?;
    Ok(())
}

/// Checks that the instruction right before the current one is a Secp256k1 precompile
/// instruction with exactly one signature whose signature, eth address and message all live in
/// that same instruction (the 3 instruction indexes == its own index). The runtime already
/// verified the signature; returns (eth address, signed message bytes).
///
/// Top-level only: introspection reads "the instruction before the current top-level one", so a
/// CPI caller would make that index refer to ITS instruction. We refuse any CPI (stack height)
/// and require the current top-level instruction to be this program's.
fn read_secp256k1_ix(ix_sysvar: &AccountInfo) -> Result<([u8; 20], Vec<u8>)> {
    require!(get_stack_height() == TRANSACTION_LEVEL_STACK_HEIGHT, PasajeError::CpiNotAllowed);
    let current = load_current_index_checked(ix_sysvar)? as usize;
    require!(load_instruction_at_checked(current, ix_sysvar)?.program_id == crate::ID, PasajeError::CpiNotAllowed);
    require!(current > 0, PasajeError::MissingSecp256k1Ix);
    let idx = current - 1;
    let ix = load_instruction_at_checked(idx, ix_sysvar)?;
    require!(ix.program_id == SECP256K1_PROGRAM_ID, PasajeError::MissingSecp256k1Ix);
    let me = u8::try_from(idx).map_err(|_| PasajeError::BadSecp256k1Ix)?;
    let d = &ix.data;
    // 1 count byte + one 11-byte offsets struct
    require!(d.len() >= 12 && d[0] == 1, PasajeError::BadSecp256k1Ix);
    let rd = |o: usize| u16::from_le_bytes([d[o], d[o + 1]]) as usize;
    let (sig_off, sig_ix) = (rd(1), d[3]);
    let (eth_off, eth_ix) = (rd(4), d[6]);
    let (msg_off, msg_len, msg_ix) = (rd(7), rd(9), d[11]);
    require!(sig_ix == me && eth_ix == me && msg_ix == me, PasajeError::BadSecp256k1Ix);
    require!(sig_off + 65 <= d.len() && eth_off + 20 <= d.len() && msg_off + msg_len <= d.len(), PasajeError::BadSecp256k1Ix);
    let mut eth = [0u8; 20];
    eth.copy_from_slice(&d[eth_off..eth_off + 20]);
    Ok((eth, d[msg_off..msg_off + msg_len].to_vec()))
}

// ───────────────────────────── accounts ─────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// Stablecoin mint (devnet USDC in production config).
    pub mint: Pubkey,
    pub mint_decimals: u8,
    /// Fare in bolivares x100 (220.00 Bs = 22_000).
    pub fare_bs_cents: u64,
    pub rate_authority: Pubkey,
    pub max_rate_age_s: i64,
    pub fee_bps: u16,
    /// Token account (of `mint`) that receives fees.
    pub treasury: Pubkey,
    #[max_len(8)]
    pub rail_operators: Vec<Pubkey>,
    /// Thin read-only liquidity view: tokens in the vault backing passes, fees paid out.
    pub total_backing: u64,
    pub total_fees: u64,
    pub total_fares_sold: u64,
    pub total_fares_paid: u64,
    pub bump: u8,
    pub vault_bump: u8,
    /// Allowlisted unit registrars (cooperatives) that may co-sign register_unit.
    #[max_len(8)]
    pub unit_registrars: Vec<Pubkey>,
    /// Proposed admin (two-step transfer); default = none.
    pub pending_admin: Pubkey,
    /// Cluster tag bound into every EVM-signed message (cross-cluster replay protection).
    #[max_len(16)]
    pub cluster: String,
}

#[account]
#[derive(InitSpace)]
pub struct RateFeed {
    /// Bolivares per 1 USD x 10^4 (BCV official rate).
    pub bs_per_usd_e4: u64,
    pub updated_at: i64,
    /// sha256 of the BCV page snapshot the oracle read.
    pub source_hash: [u8; 32],
    pub bump: u8,
    /// One-shot admin override: the next set_rate may move more than MAX_RATE_JUMP_BPS.
    pub jump_allowed: bool,
}

#[account]
#[derive(InitSpace)]
pub struct Unit {
    pub driver: Pubkey,
    pub driver_token: Pubkey,
    pub name_hash: [u8; 32],
    #[max_len(32)]
    pub name: String,
    #[max_len(48)]
    pub route: String,
    pub active: bool,
    pub fares_collected: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct FarePass {
    /// 0 = Solana pubkey owner, 1 = EVM address owner (Coco).
    pub kind: u8,
    /// Solana pubkey, or EVM address left-padded with 12 zero bytes.
    pub owner: [u8; 32],
    pub fares_remaining: u64,
    /// Exact token units in the vault backing this pass's fares.
    pub backing: u64,
    /// Price per fare of the latest pack (token units, fixed at purchase).
    pub price_per_fare: u64,
    pub rides_total: u64,
    /// Next expected EVM nonce (replay protection for kind-1 actions).
    pub nonce: u64,
    pub sms_delegate: Pubkey,
    pub sms_max_per_day: u32,
    pub sms_day_index: i64,
    pub sms_used_today: u32,
    pub bump: u8,
    /// Last SMS fare_refs (retry de-duplication) and the next slot to overwrite.
    pub sms_recent_refs: [[u8; 16]; 4],
    pub sms_ref_cursor: u8,
}

/// Idempotency receipt of one rail deposit: ["rail_ref", operator, rail_ref].
#[account]
#[derive(InitSpace)]
pub struct RailReceipt {
    pub bump: u8,
}

impl FarePass {
    pub fn owner_seed(&self) -> &[u8] {
        owner_seed(self.kind, &self.owner)
    }
}

#[account]
#[derive(InitSpace)]
pub struct GasPool {
    pub daily_cap_lamports: u64,
    pub spent_today: u64,
    pub day_index: i64,
    #[max_len(5)]
    pub relayers: Vec<Pubkey>,
    pub bump: u8,
}

// ───────────────────────────── contexts ─────────────────────────────

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + RateFeed::INIT_SPACE, seeds = [b"rate"], bump)]
    pub rate_feed: Account<'info, RateFeed>,
    pub mint: Account<'info, Mint>,
    #[account(init, payer = admin, seeds = [b"vault"], bump, token::mint = mint, token::authority = config)]
    pub vault: Account<'info, TokenAccount>,
    /// Never the vault nor any token account the Config PDA controls (fees would be trapped).
    #[account(token::mint = mint,
        constraint = treasury.key() != vault.key() && treasury.owner != config.key() @ PasajeError::InvalidTreasury)]
    pub treasury: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    /// Only the program's upgrade authority may initialise (no front-running after deploy).
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ PasajeError::NotUpgradeAuthority)]
    pub program: Program<'info, crate::program::Pasaje>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ PasajeError::NotUpgradeAuthority)]
    pub program_data: Account<'info, ProgramData>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin @ PasajeError::Unauthorized)]
    pub config: Account<'info, Config>,
    /// The vault's authority is the Config PDA, so this also excludes treasury == vault.
    #[account(token::mint = config.mint, constraint = treasury.owner != config.key() @ PasajeError::InvalidTreasury)]
    pub treasury: Account<'info, TokenAccount>,
}

#[derive(Accounts)]
pub struct UpdateConfigNoTreasury<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin @ PasajeError::Unauthorized)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct AcceptAdmin<'info> {
    pub new_admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump,
        constraint = config.pending_admin != Pubkey::default() && config.pending_admin == new_admin.key() @ PasajeError::NotPendingAdmin)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct AdminRate<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin @ PasajeError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"rate"], bump = rate_feed.bump)]
    pub rate_feed: Account<'info, RateFeed>,
}

#[derive(Accounts)]
pub struct SetRate<'info> {
    pub rate_authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = rate_authority @ PasajeError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"rate"], bump = rate_feed.bump)]
    pub rate_feed: Account<'info, RateFeed>,
}

#[derive(Accounts)]
#[instruction(name_hash: [u8; 32])]
pub struct RegisterUnit<'info> {
    #[account(mut)]
    pub driver: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = driver, space = 8 + Unit::INIT_SPACE, seeds = [b"unit", name_hash.as_ref()], bump)]
    pub unit: Account<'info, Unit>,
    #[account(token::mint = config.mint, token::authority = driver)]
    pub driver_token: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
    /// The admin or an allowlisted unit registrar co-signs (checked in the handler).
    pub approver: Signer<'info>,
}

#[derive(Accounts)]
pub struct ReassignUnit<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin @ PasajeError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"unit", unit.name_hash.as_ref()], bump = unit.bump)]
    pub unit: Account<'info, Unit>,
    /// CHECK: any key; it only becomes the unit driver. Its payout account is checked below.
    pub new_driver: UncheckedAccount<'info>,
    #[account(token::mint = config.mint, token::authority = new_driver)]
    pub driver_token: Account<'info, TokenAccount>,
}

#[derive(Accounts)]
pub struct DriverUnit<'info> {
    pub driver: Signer<'info>,
    #[account(mut, seeds = [b"unit", unit.name_hash.as_ref()], bump = unit.bump, has_one = driver @ PasajeError::Unauthorized)]
    pub unit: Account<'info, Unit>,
}

#[derive(Accounts)]
pub struct UpdateUnitPayout<'info> {
    pub driver: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"unit", unit.name_hash.as_ref()], bump = unit.bump, has_one = driver @ PasajeError::Unauthorized)]
    pub unit: Account<'info, Unit>,
    #[account(token::mint = config.mint, token::authority = driver)]
    pub driver_token: Account<'info, TokenAccount>,
}

#[derive(Accounts)]
#[instruction(kind: u8, owner: [u8; 32])]
pub struct BuyPack<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [b"rate"], bump = rate_feed.bump)]
    pub rate_feed: Account<'info, RateFeed>,
    #[account(init_if_needed, payer = payer, space = 8 + FarePass::INIT_SPACE,
        seeds = [b"farepass", owner_seed(kind, &owner)], bump)]
    pub pass: Account<'info, FarePass>,
    #[account(mut, token::mint = config.mint, token::authority = payer)]
    pub payer_token: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"vault"], bump = config.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(kind: u8, owner: [u8; 32], fares: u32, rail_ref: [u8; 32])]
pub struct CreditPack<'info> {
    #[account(mut)]
    pub operator: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [b"rate"], bump = rate_feed.bump)]
    pub rate_feed: Account<'info, RateFeed>,
    #[account(init_if_needed, payer = operator, space = 8 + FarePass::INIT_SPACE,
        seeds = [b"farepass", owner_seed(kind, &owner)], bump)]
    pub pass: Account<'info, FarePass>,
    #[account(mut, token::mint = config.mint, token::authority = operator)]
    pub operator_token: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"vault"], bump = config.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    #[account(init, payer = operator, space = 8 + RailReceipt::INIT_SPACE,
        seeds = [b"rail_ref", operator.key().as_ref(), rail_ref.as_ref()], bump)]
    pub receipt: Account<'info, RailReceipt>,
}

#[derive(Accounts)]
pub struct PayFare<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"farepass", owner.key().as_ref()], bump = pass.bump,
        constraint = pass.kind == KIND_SOLANA @ PasajeError::WrongPassKind)]
    pub pass: Account<'info, FarePass>,
    #[account(mut, seeds = [b"unit", unit.name_hash.as_ref()], bump = unit.bump)]
    pub unit: Account<'info, Unit>,
    #[account(mut, address = unit.driver_token @ PasajeError::WrongDriverAccount)]
    pub driver_token: Account<'info, TokenAccount>,
    #[account(mut, address = config.treasury @ PasajeError::WrongTreasury)]
    pub treasury: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"vault"], bump = config.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct PayFareEvm<'info> {
    /// Relayer / fee payer: anyone. Funds only ever go to the unit driver and the treasury.
    pub submitter: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"farepass", pass.owner_seed()], bump = pass.bump)]
    pub pass: Account<'info, FarePass>,
    #[account(mut, seeds = [b"unit", unit.name_hash.as_ref()], bump = unit.bump)]
    pub unit: Account<'info, Unit>,
    #[account(mut, address = unit.driver_token @ PasajeError::WrongDriverAccount)]
    pub driver_token: Account<'info, TokenAccount>,
    #[account(mut, address = config.treasury @ PasajeError::WrongTreasury)]
    pub treasury: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"vault"], bump = config.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    /// CHECK: verified by address (instructions sysvar).
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SmsPayFare<'info> {
    pub delegate: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"farepass", pass.owner_seed()], bump = pass.bump)]
    pub pass: Account<'info, FarePass>,
    #[account(mut, seeds = [b"unit", unit.name_hash.as_ref()], bump = unit.bump)]
    pub unit: Account<'info, Unit>,
    #[account(mut, address = unit.driver_token @ PasajeError::WrongDriverAccount)]
    pub driver_token: Account<'info, TokenAccount>,
    #[account(mut, address = config.treasury @ PasajeError::WrongTreasury)]
    pub treasury: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"vault"], bump = config.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct OwnerPass<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"farepass", owner.key().as_ref()], bump = pass.bump,
        constraint = pass.kind == KIND_SOLANA @ PasajeError::WrongPassKind)]
    pub pass: Account<'info, FarePass>,
}

#[derive(Accounts)]
pub struct EvmPass<'info> {
    pub submitter: Signer<'info>,
    #[account(mut, seeds = [b"farepass", pass.owner_seed()], bump = pass.bump)]
    pub pass: Account<'info, FarePass>,
    /// CHECK: verified by address (instructions sysvar).
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
    /// Read for the cluster tag of the signed message.
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct RevokeSms<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [b"farepass", pass.owner_seed()], bump = pass.bump)]
    pub pass: Account<'info, FarePass>,
}

#[derive(Accounts)]
pub struct InitGasPool<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin @ PasajeError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + GasPool::INIT_SPACE, seeds = [b"gas_pool"], bump)]
    pub gas_pool: Account<'info, GasPool>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminGasPool<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin @ PasajeError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"gas_pool"], bump = gas_pool.bump)]
    pub gas_pool: Account<'info, GasPool>,
}

#[derive(Accounts)]
pub struct FundGasPool<'info> {
    #[account(mut)]
    pub funder: Signer<'info>,
    #[account(mut, seeds = [b"gas_pool"], bump = gas_pool.bump)]
    pub gas_pool: Account<'info, GasPool>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RefillRelayer<'info> {
    #[account(mut)]
    pub relayer: Signer<'info>,
    #[account(mut, seeds = [b"gas_pool"], bump = gas_pool.bump)]
    pub gas_pool: Account<'info, GasPool>,
}

// ───────────────────────────── events ─────────────────────────────

#[event]
pub struct ConfigUpdated { pub fare_bs_cents: u64, pub fee_bps: u16, pub max_rate_age_s: i64, pub treasury: Pubkey }
#[event]
pub struct RailOperatorsSet { pub operators: Vec<Pubkey> }
#[event]
pub struct RateUpdated { pub bs_per_usd_e4: u64, pub source_hash: [u8; 32], pub updated_at: i64 }
#[event]
pub struct UnitRegistered { pub unit: Pubkey, pub driver: Pubkey, pub driver_token: Pubkey, pub name: String, pub route: String, pub approver: Pubkey }
#[event]
pub struct UnitReassigned { pub unit: Pubkey, pub driver: Pubkey, pub driver_token: Pubkey, pub active: bool }
#[event]
pub struct UnitRegistrarsSet { pub registrars: Vec<Pubkey> }
#[event]
pub struct RateJumpAllowed { pub admin: Pubkey }
#[event]
pub struct RateAuthoritySet { pub rate_authority: Pubkey }
#[event]
pub struct AdminProposed { pub pending_admin: Pubkey }
#[event]
pub struct AdminChanged { pub admin: Pubkey }
#[event]
pub struct UnitActiveSet { pub unit: Pubkey, pub active: bool }
#[event]
pub struct UnitPayoutUpdated { pub unit: Pubkey, pub driver_token: Pubkey }
#[event]
pub struct PackBought {
    pub pass: Pubkey, pub payer: Pubkey, pub kind: u8, pub owner: [u8; 32], pub fares: u32,
    pub price_per_fare: u64, pub amount: u64, pub rate_e4: u64,
}
#[event]
pub struct PackCredited {
    pub pass: Pubkey, pub operator: Pubkey, pub kind: u8, pub owner: [u8; 32], pub fares: u32,
    pub price_per_fare: u64, pub amount: u64, pub rate_e4: u64, pub rail_ref: [u8; 32],
}
#[event]
pub struct FarePaid {
    pub unit: Pubkey, pub driver: Pubkey, pub pass: Pubkey, pub fares: u8, pub amount: u64,
    pub driver_amount: u64, pub fee: u64, pub fares_remaining: u64, pub fare_ref: [u8; 16],
}
#[event]
pub struct SmsDelegateSet { pub pass: Pubkey, pub delegate: Pubkey, pub max_fares_per_day: u32 }
#[event]
pub struct SmsDelegateRevoked { pub pass: Pubkey }
#[event]
pub struct RelayersSet { pub relayers: Vec<Pubkey>, pub daily_cap_lamports: u64 }
#[event]
pub struct GasFunded { pub funder: Pubkey, pub lamports: u64 }
#[event]
pub struct GasRefilled { pub relayer: Pubkey, pub lamports: u64, pub spent_today: u64 }

#[error_code]
pub enum PasajeError {
    #[msg("Invalid parameter")]
    InvalidParam,
    #[msg("Signer is not authorized for this action")]
    Unauthorized,
    #[msg("Fee is above the cap")]
    FeeTooHigh,
    #[msg("BCV rate is missing or too old")]
    StaleRate,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("Unit name or route is empty or too long")]
    InvalidName,
    #[msg("name_hash is not sha256 of the normalized name")]
    NameHashMismatch,
    #[msg("Invalid pass owner or kind")]
    InvalidOwner,
    #[msg("Fare count is zero or above the cap")]
    InvalidFareCount,
    #[msg("Signer is not an allowlisted rail operator")]
    NotRailOperator,
    #[msg("Unit is not active")]
    UnitInactive,
    #[msg("Not enough fares left on the pass")]
    NotEnoughFares,
    #[msg("Token account is not the unit driver payout account")]
    WrongDriverAccount,
    #[msg("Token account is not the treasury")]
    WrongTreasury,
    #[msg("Wrong pass kind for this instruction")]
    WrongPassKind,
    #[msg("Missing Secp256k1 precompile instruction right before this one")]
    MissingSecp256k1Ix,
    #[msg("Malformed Secp256k1 precompile instruction")]
    BadSecp256k1Ix,
    #[msg("EVM signature is not from the pass owner")]
    WrongEvmSigner,
    #[msg("Signed EVM message does not match")]
    EvmMessageMismatch,
    #[msg("Signature expired")]
    SignatureExpired,
    #[msg("Nonce does not match the pass nonce")]
    BadNonce,
    #[msg("Signer is not the pass SMS delegate")]
    NotSmsDelegate,
    #[msg("Over the SMS delegate daily fare cap")]
    OverSmsDailyCap,
    #[msg("Signer is not a whitelisted relayer")]
    NotRelayer,
    #[msg("Amount over the daily cap")]
    OverDailyCap,
    #[msg("Gas pool has not enough lamports")]
    PoolEmpty,
    #[msg("Approver is not the admin or an allowlisted unit registrar")]
    NotUnitRegistrar,
    #[msg("Rate updated too recently")]
    RateTooSoon,
    #[msg("Rate change above 25 % without an admin override")]
    RateJumpTooLarge,
    #[msg("Treasury cannot be the vault or a Config-owned token account")]
    InvalidTreasury,
    #[msg("Signer is not the pending admin")]
    NotPendingAdmin,
    #[msg("EVM-authorised instructions must be top-level (no CPI)")]
    CpiNotAllowed,
    #[msg("This SMS fare_ref was already paid")]
    DuplicateFareRef,
    #[msg("Cluster tag must be 1-16 chars of [a-z0-9-]")]
    InvalidCluster,
    #[msg("Signer is not the program upgrade authority")]
    NotUpgradeAuthority,
}
