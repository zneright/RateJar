//! # rate_jar_vault
//!
//! Target-rate remittance (padala) vault with household budget jars.
//!
//! * Each jar is addressed by a Protocol 30 CAP-84 muxed contract address:
//!   the vault's own `C...` address plus the jar id as the mux id, which
//!   encodes as a `W...` strkey. Deposits route by `MuxedAddress::id()`;
//!   storage is never keyed by a muxed address.
//! * Orders escrow USDC until `oracle_guard` validates a USD/PHP rate that
//!   reaches the target (and, after the partner spread, the floor), or until
//!   the deadline fallback runs. Anyone may trigger a valid order.
//! * Settlement locks the rate: in the same transaction the FX partner pays
//!   `amount x effective_rate` in the peso token (from an allowance it gave
//!   this vault) and receives the USDC. Jars hold, and pay out, pesos.
//! * Tokens sent to the vault with a plain transfer (not through
//!   `deposit_to_jar`) belong to no jar. They are never counted as jar money;
//!   the owner files them with `assign_pesos` or gets them back with
//!   `recover_usdc`, neither of which can touch jars or escrowed orders.
//! * Receipts, override notes and Travel-Rule attestations are recorded as
//!   SHA-256 hashes only. No personal data is stored on-chain.
//!
//! Rates are PHP per USD scaled by 10^7; times are Unix seconds (contracts
//! read whole-second ledger time even under CAP-88).
#![no_std]

mod events;
mod oracle;
mod types;
#[cfg(test)]
mod test;

pub use oracle::{GuardError, RateQuote};
pub use types::*;

use events::*;
use oracle::OracleGuardClient;
use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error, token::TokenClient, Address, BytesN,
    Env, MuxedAddress, Vec,
};

const BPS_DENOMINATOR: i128 = 10_000;
/// Rates are PHP per USD scaled by 10^7; both tokens use 7 decimals.
const RATE_SCALE: i128 = 10_000_000;
const MAX_JARS: u64 = 8;
const MAX_SPLITS: u32 = 8;
const MAX_SPREAD_BPS: u32 = 1_000; // 10%
const MAX_ORDER_HORIZON_SECS: u64 = 90 * 24 * 60 * 60;
const OVERRIDE_LIFETIME_SECS: u64 = 48 * 60 * 60;
const FAST_LANE_WINDOW_SECS: u64 = 30 * 24 * 60 * 60;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 100 * DAY_IN_LEDGERS;
// Covers the longest order horizon (90 days) with margin, for the instance as
// well as each entry: a quiet vault must outlive the order it is holding.
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;
// The WASM is one large entry shared by every vault, and rent grows with size
// (120 days of it cost 400 XLM on Testnet). The network restores archived code
// automatically, so it gets a shorter lifetime.
const CODE_TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
const CODE_TTL_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Cosigners,
    JarCount,
    NextOrderId,
    NextOverrideId,
    /// USDC held for pending orders.
    Escrowed,
    Jar(u64),
    Order(u64),
    Receipt(BytesN<32>),
    Override(u64),
    /// Optional CAP-87 post-quantum guardian (an ML-DSA-65 contract account).
    PqGuardian,
}

#[contract]
pub struct RateJarVault;

#[contractimpl]
impl RateJarVault {
    /// Runs exactly once, at deployment. This is the vault's re-init guard:
    /// there is no separate `init` to front-run or call twice.
    pub fn __constructor(
        env: Env,
        owner: Address,
        token: Address,
        peso_token: Address,
        fx_partner: Address,
        oracle_guard: Address,
        receipt_recorder: Address,
    ) {
        // Jar pesos and escrowed USDC are accounted separately, and the
        // partner must be a third party for the swap to mean anything.
        let vault = env.current_contract_address();
        if token == peso_token || fx_partner == owner || fx_partner == vault || owner == vault {
            panic_with_error!(&env, VaultError::InvalidConfig);
        }
        let config = VaultConfig {
            owner,
            token,
            peso_token,
            fx_partner,
            oracle_guard,
            receipt_recorder,
            frozen: false,
        };
        let storage = env.storage().instance();
        storage.set(&DataKey::Config, &config);
        storage.set(&DataKey::JarCount, &0u64);
        storage.set(&DataKey::NextOrderId, &1u64);
        storage.set(&DataKey::NextOverrideId, &1u64);
        storage.set(&DataKey::Escrowed, &0i128);
        storage.set(&DataKey::Cosigners, &Vec::<Address>::new(&env));
        extend_instance(&env);
    }

    // =====================================================================
    // Owner administration
    // =====================================================================

    /// Creates a jar and returns its id (1-based). The jar's deposit address
    /// is this contract's address muxed with that id (`W...`).
    ///
    /// With the post-quantum lock on this needs the guardian too: a new jar
    /// names a new payout address, so otherwise a stolen owner key could add
    /// its own jar and move money into it with an override.
    pub fn create_jar(
        env: Env,
        kind: JarKind,
        tier: TrustTier,
        recipient: Address,
        fast_lane_cap: i128,
    ) -> Result<u64, VaultError> {
        let config = load_config(&env);
        config.owner.require_auth();
        require_pq_guardian(&env);
        if fast_lane_cap < 0 || (fast_lane_cap > 0 && tier != TrustTier::Emergency) {
            return Err(VaultError::InvalidConfig);
        }
        ensure_payable(&env, &recipient)?;
        let count: u64 = env.storage().instance().get(&DataKey::JarCount).unwrap();
        if count >= MAX_JARS {
            return Err(VaultError::TooManyJars);
        }
        let id = count + 1;
        let jar = Jar {
            id,
            kind,
            tier,
            recipient: recipient.clone(),
            balance: 0,
            fast_lane_cap,
            fast_lane_used: 0,
            fast_lane_window_start: env.ledger().timestamp(),
        };
        save_jar(&env, &jar);
        env.storage().instance().set(&DataKey::JarCount, &id);
        extend_instance(&env);
        JarCreated {
            jar_id: id,
            recipient,
        }
        .publish(&env);
        Ok(id)
    }

    /// Registers exactly two distinct family co-signers for the Emergency
    /// fast lane. Neither may be the owner.
    pub fn set_emergency_cosigners(env: Env, cosigners: Vec<Address>) -> Result<(), VaultError> {
        let config = load_config(&env);
        config.owner.require_auth();
        if cosigners.len() != 2 {
            return Err(VaultError::InvalidCosigners);
        }
        let first = cosigners.get_unchecked(0);
        let second = cosigners.get_unchecked(1);
        if first == second || first == config.owner || second == config.owner {
            return Err(VaultError::InvalidCosigners);
        }
        env.storage().instance().set(&DataKey::Cosigners, &cosigners);
        extend_instance(&env);
        Ok(())
    }

    pub fn set_jar_recipient(env: Env, jar_id: u64, recipient: Address) -> Result<(), VaultError> {
        let config = load_config(&env);
        config.owner.require_auth();
        require_pq_guardian(&env);
        ensure_payable(&env, &recipient)?;
        let mut jar = load_jar(&env, jar_id)?;
        jar.recipient = recipient.clone();
        save_jar(&env, &jar);
        extend_instance(&env);
        JarRecipientSet { jar_id, recipient }.publish(&env);
        Ok(())
    }

    /// Pauses deposits, new orders, triggers, claims and override approvals.
    /// Cancelling a pending order (a full refund) stays available. With the
    /// post-quantum lock on, freezing stays one signature (it only protects),
    /// but lifting a freeze also needs the guardian.
    pub fn emergency_freeze(env: Env, frozen: bool) {
        let mut config = load_config(&env);
        config.owner.require_auth();
        if !frozen {
            require_pq_guardian(&env);
        }
        config.frozen = frozen;
        env.storage().instance().set(&DataKey::Config, &config);
        extend_instance(&env);
        FreezeSet { frozen }.publish(&env);
    }

    /// Turns the CAP-87 post-quantum lock on, swaps its key, or turns it off.
    ///
    /// The guardian is a `pq_guardian` contract account holding one ML-DSA-65
    /// key. While it is set, adding a jar, changing a jar's payout address and
    /// lifting a freeze need its signature next to the owner's. Setting a new guardian
    /// needs that guardian's signature too (proof the key works before it can
    /// lock anything), and removing or replacing one needs the current
    /// guardian, so a stolen owner key alone can't switch the lock off.
    pub fn set_pq_guardian(env: Env, guardian: Option<Address>) {
        let config = load_config(&env);
        config.owner.require_auth();
        require_pq_guardian(&env);
        match &guardian {
            Some(next) => {
                next.require_auth();
                env.storage().instance().set(&DataKey::PqGuardian, next);
            }
            None => env.storage().instance().remove(&DataKey::PqGuardian),
        }
        extend_instance(&env);
        PqGuardianSet { guardian }.publish(&env);
    }

    pub fn pq_guardian(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::PqGuardian)
    }

    pub fn set_receipt_recorder(env: Env, recorder: Address) {
        let mut config = load_config(&env);
        config.owner.require_auth();
        config.receipt_recorder = recorder;
        env.storage().instance().set(&DataKey::Config, &config);
        extend_instance(&env);
    }

    // =====================================================================
    // Deposits and claims
    // =====================================================================

    /// Deposits `amount` pesos into the jar addressed by `jar`, a CAP-84
    /// muxed address of this vault (`W...`). `from` may itself be muxed; its
    /// underlying address authorizes and pays.
    pub fn deposit_to_jar(
        env: Env,
        from: MuxedAddress,
        jar: MuxedAddress,
        amount: i128,
    ) -> Result<(), VaultError> {
        let config = load_config(&env);
        ensure_not_frozen(&config)?;
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        if jar.address() != env.current_contract_address() {
            return Err(VaultError::InvalidJarAddress);
        }
        let jar_id = jar.id().ok_or(VaultError::MissingJarId)?;
        let mut stored = load_jar(&env, jar_id)?;

        let payer = from.address();
        payer.require_auth();
        pesos(&env, &config).transfer(&payer, env.current_contract_address(), &amount);

        stored.balance = stored
            .balance
            .checked_add(amount)
            .ok_or(VaultError::ArithmeticOverflow)?;
        save_jar(&env, &stored);
        extend_instance(&env);
        Deposited {
            jar_id,
            from: payer,
            from_mux_id: from.id(),
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// The jar's recipient withdraws from its balance.
    pub fn claim_from_jar(env: Env, jar_id: u64, amount: i128) -> Result<(), VaultError> {
        let config = load_config(&env);
        ensure_not_frozen(&config)?;
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let mut jar = load_jar(&env, jar_id)?;
        jar.recipient.require_auth();
        if amount > jar.balance {
            return Err(VaultError::InsufficientJarBalance);
        }
        jar.balance -= amount;
        save_jar(&env, &jar);
        pesos(&env, &config).transfer(&env.current_contract_address(), &jar.recipient, &amount);
        extend_instance(&env);
        Claimed {
            jar_id,
            recipient: jar.recipient,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    // =====================================================================
    // Money sent to the vault without a jar
    // =====================================================================

    /// Pesos held by the vault that belong to no jar: someone used a plain
    /// token transfer. A contract can't see the mux id of a transfer it did
    /// not run, so they can't be credited automatically.
    pub fn unassigned_pesos(env: Env) -> Result<i128, VaultError> {
        let config = load_config(&env);
        let held = pesos(&env, &config).balance(&env.current_contract_address());
        let mut in_jars: i128 = 0;
        for jar in Self::jars(env.clone()).iter() {
            in_jars = in_jars
                .checked_add(jar.balance)
                .ok_or(VaultError::ArithmeticOverflow)?;
        }
        Ok(held - in_jars)
    }

    /// USDC held by the vault beyond what pending orders escrow.
    pub fn unassigned_usdc(env: Env) -> i128 {
        let config = load_config(&env);
        token(&env, &config).balance(&env.current_contract_address()) - load_escrowed(&env)
    }

    /// The owner puts all unassigned pesos into one jar. Returns the amount.
    pub fn assign_pesos(env: Env, jar_id: u64) -> Result<i128, VaultError> {
        let config = load_config(&env);
        ensure_not_frozen(&config)?;
        config.owner.require_auth();
        let mut jar = load_jar(&env, jar_id)?;
        let amount = Self::unassigned_pesos(env.clone())?;
        if amount <= 0 {
            return Err(VaultError::NothingUnassigned);
        }
        jar.balance = jar
            .balance
            .checked_add(amount)
            .ok_or(VaultError::ArithmeticOverflow)?;
        save_jar(&env, &jar);
        extend_instance(&env);
        PesosAssigned { jar_id, amount }.publish(&env);
        Ok(amount)
    }

    /// Returns unassigned USDC to the owner. Escrow for pending orders is out
    /// of reach, and like `cancel_order` this works while frozen.
    pub fn recover_usdc(env: Env) -> Result<i128, VaultError> {
        let config = load_config(&env);
        config.owner.require_auth();
        let amount = Self::unassigned_usdc(env.clone());
        if amount <= 0 {
            return Err(VaultError::NothingUnassigned);
        }
        token(&env, &config).transfer(&env.current_contract_address(), &config.owner, &amount);
        extend_instance(&env);
        UsdcRecovered { amount }.publish(&env);
        Ok(amount)
    }

    // =====================================================================
    // Target-rate orders
    // =====================================================================

    /// Escrows `amount` from the owner until the order settles, refunds or is
    /// cancelled. `splits` must cover existing, distinct jars and sum to
    /// exactly 10,000 bps.
    #[allow(clippy::too_many_arguments)]
    pub fn create_order(
        env: Env,
        amount: i128,
        target_rate: i128,
        partner_spread_bps: u32,
        min_effective_rate: i128,
        splits: Vec<Split>,
        deadline_ts: u64,
        fallback: DeadlineFallback,
        attestation_hash: BytesN<32>,
    ) -> Result<u64, VaultError> {
        let config = load_config(&env);
        ensure_not_frozen(&config)?;
        config.owner.require_auth();

        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        if target_rate <= 0 || min_effective_rate <= 0 {
            return Err(VaultError::InvalidRate);
        }
        if partner_spread_bps > MAX_SPREAD_BPS {
            return Err(VaultError::InvalidSpread);
        }
        let now = env.ledger().timestamp();
        if deadline_ts <= now || deadline_ts > now.saturating_add(MAX_ORDER_HORIZON_SECS) {
            return Err(VaultError::InvalidDeadline);
        }
        validate_splits(&env, &splits)?;

        token(&env, &config).transfer(&config.owner, env.current_contract_address(), &amount);
        add_escrow(&env, amount)?;

        let id: u64 = env.storage().instance().get(&DataKey::NextOrderId).unwrap();
        env.storage().instance().set(&DataKey::NextOrderId, &(id + 1));
        let order = Order {
            id,
            owner: config.owner.clone(),
            amount,
            target_rate,
            partner_spread_bps,
            min_effective_rate,
            splits,
            deadline_ts,
            fallback,
            attestation_hash,
            status: OrderStatus::Pending,
            created_ts: now,
            settled_rate: 0,
            effective_rate: 0,
            peso_amount: 0,
        };
        save_order(&env, &order);
        extend_instance(&env);
        OrderCreated {
            order_id: id,
            amount,
            target_rate,
            min_effective_rate,
            deadline_ts,
            fallback,
        }
        .publish(&env);
        Ok(id)
    }

    /// Full refund of a pending order to its owner.
    pub fn cancel_order(env: Env, order_id: u64) -> Result<(), VaultError> {
        let config = load_config(&env);
        let mut order = load_order(&env, order_id)?;
        order.owner.require_auth();
        if order.status != OrderStatus::Pending {
            return Err(VaultError::OrderNotPending);
        }
        order.status = OrderStatus::Cancelled;
        save_order(&env, &order);
        add_escrow(&env, -order.amount)?;
        token(&env, &config).transfer(&env.current_contract_address(), &order.owner, &order.amount);
        extend_instance(&env);
        OrderCancelled {
            order_id,
            amount: order.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Permissionless: anyone (usually the keeper) may call this. It can only
    /// settle at a rate `oracle_guard` validated, or refund the owner.
    ///
    /// * Before the deadline it settles when the mid-market rate reaches the
    ///   target and the effective rate clears the floor; otherwise it returns
    ///   the oracle's error, `TargetNotReached` or `EffectiveRateBelowFloor`.
    /// * From the deadline on, `SendAtCurrent` settles if the oracle is valid
    ///   and the floor holds, else refunds; `Refund` refunds unless the target
    ///   itself is met.
    pub fn trigger_order(env: Env, order_id: u64) -> Result<OrderStatus, VaultError> {
        let config = load_config(&env);
        ensure_not_frozen(&config)?;
        let mut order = load_order(&env, order_id)?;
        if order.status != OrderStatus::Pending {
            return Err(VaultError::OrderNotPending);
        }
        let past_deadline = env.ledger().timestamp() >= order.deadline_ts;

        let oracle = OracleGuardClient::new(&env, &config.oracle_guard);
        let quote = match oracle.try_get_validated_rate() {
            // Defense in depth: never settle on a non-positive rate, even if
            // the configured guard were to return one.
            Ok(Ok(quote)) if quote.rate > 0 => Some(quote),
            // Fail closed. Before the deadline, surface the guard's own error
            // (e.g. OracleJumpTooHigh #109) so clients can decode it.
            Ok(Err(_)) | Err(Err(_)) if !past_deadline => {
                panic_with_error!(&env, VaultError::OracleUnavailable)
            }
            Err(Ok(guard_error)) if !past_deadline => panic_with_error!(&env, guard_error),
            _ => None,
        };

        let outcome = match quote {
            Some(quote) => {
                let effective = effective_rate(quote.rate, order.partner_spread_bps)?;
                let target_hit = quote.rate >= order.target_rate;
                let floor_ok = effective >= order.min_effective_rate;
                if target_hit && floor_ok {
                    Some((quote.rate, effective))
                } else if !past_deadline {
                    return Err(if target_hit {
                        VaultError::EffectiveRateBelowFloor
                    } else {
                        VaultError::TargetNotReached
                    });
                } else if order.fallback == DeadlineFallback::SendAtCurrent && floor_ok {
                    Some((quote.rate, effective))
                } else {
                    None
                }
            }
            None => None,
        };

        // Lock the rate: the partner pays the pesos first, then gets the USDC.
        // If it can't (no allowance or balance), fail closed: keep the order
        // pending before the deadline, refund the owner after it.
        let outcome = match outcome {
            Some((rate, effective)) => {
                let peso_amount = order
                    .amount
                    .checked_mul(effective)
                    .ok_or(VaultError::ArithmeticOverflow)?
                    / RATE_SCALE;
                let vault = env.current_contract_address();
                let swapped = peso_amount > 0
                    && matches!(
                        pesos(&env, &config).try_transfer_from(&vault, &config.fx_partner, &vault, &peso_amount),
                        Ok(Ok(()))
                    );
                if swapped {
                    token(&env, &config).transfer(&vault, &config.fx_partner, &order.amount);
                    Some((rate, effective, peso_amount))
                } else if !past_deadline {
                    return Err(VaultError::PartnerLiquidityUnavailable);
                } else {
                    None
                }
            }
            None => None,
        };

        // Settled or refunded, the USDC leaves escrow either way.
        add_escrow(&env, -order.amount)?;
        let status = match outcome {
            Some((rate, effective, peso_amount)) => {
                let allocations = allocate(&env, &order, peso_amount)?;
                order.status = OrderStatus::Settled;
                order.settled_rate = rate;
                order.effective_rate = effective;
                order.peso_amount = peso_amount;
                save_order(&env, &order);
                OrderSettled {
                    order_id,
                    rate,
                    effective_rate: effective,
                    peso_amount,
                    allocations,
                    attestation_hash: order.attestation_hash.clone(),
                }
                .publish(&env);
                OrderStatus::Settled
            }
            None => {
                order.status = OrderStatus::Refunded;
                save_order(&env, &order);
                token(&env, &config).transfer(
                    &env.current_contract_address(),
                    &order.owner,
                    &order.amount,
                );
                OrderRefunded {
                    order_id,
                    amount: order.amount,
                }
                .publish(&env);
                OrderStatus::Refunded
            }
        };
        extend_instance(&env);
        Ok(status)
    }

    // =====================================================================
    // Receipts
    // =====================================================================

    /// Records the SHA-256 of an encrypted receipt. Family receipts come from
    /// the jar's recipient, a co-signer or the owner; merchant receipts only
    /// from the configured recorder (the server behind single-use links).
    /// `replaces_hash` appends a revision; the original is never altered
    /// except to point at its successor.
    #[allow(clippy::too_many_arguments)]
    pub fn record_receipt(
        env: Env,
        uploader: Address,
        jar_id: u64,
        hash: BytesN<32>,
        amount_hint: i128,
        category: ReceiptCategory,
        role: UploaderRole,
        replaces_hash: Option<BytesN<32>>,
    ) -> Result<(), VaultError> {
        let config = load_config(&env);
        uploader.require_auth();
        let jar = load_jar(&env, jar_id)?;
        let allowed = match role {
            UploaderRole::Merchant => uploader == config.receipt_recorder,
            UploaderRole::Family => {
                uploader == jar.recipient
                    || uploader == config.owner
                    || load_cosigners(&env).contains(&uploader)
            }
        };
        if !allowed {
            return Err(VaultError::Unauthorized);
        }
        if amount_hint < 0 {
            return Err(VaultError::InvalidAmount);
        }
        let key = DataKey::Receipt(hash.clone());
        if env.storage().persistent().has(&key) {
            return Err(VaultError::DuplicateReceipt);
        }

        if let Some(previous_hash) = &replaces_hash {
            let mut previous = load_receipt(&env, previous_hash)?;
            if previous.jar_id != jar_id {
                return Err(VaultError::ReceiptJarMismatch);
            }
            if previous.superseded_by.is_some() {
                return Err(VaultError::ReceiptAlreadyRevised);
            }
            previous.superseded_by = Some(hash.clone());
            save_receipt(&env, &previous);
        }

        let receipt = Receipt {
            hash: hash.clone(),
            jar_id,
            amount_hint,
            category,
            role,
            replaces_hash: replaces_hash.clone(),
            superseded_by: None,
            recorded_ts: env.ledger().timestamp(),
        };
        save_receipt(&env, &receipt);
        extend_instance(&env);
        ReceiptRecorded {
            jar_id,
            hash,
            category,
            role,
            replaces_hash,
        }
        .publish(&env);
        Ok(())
    }

    // =====================================================================
    // One-time family overrides
    // =====================================================================

    /// A family member asks to move `amount` once from one jar to another.
    /// Expires 48 hours after it is made.
    pub fn request_override(
        env: Env,
        requester: Address,
        source_jar_id: u64,
        target_jar_id: u64,
        amount: i128,
        note_hash: BytesN<32>,
        bill_receipt_hash: Option<BytesN<32>>,
    ) -> Result<u64, VaultError> {
        requester.require_auth();
        if source_jar_id == target_jar_id {
            return Err(VaultError::SameJar);
        }
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let source = load_jar(&env, source_jar_id)?;
        let target = load_jar(&env, target_jar_id)?;
        let is_family = requester == source.recipient
            || requester == target.recipient
            || load_cosigners(&env).contains(&requester);
        if !is_family {
            return Err(VaultError::Unauthorized);
        }
        if let Some(bill) = &bill_receipt_hash {
            load_receipt(&env, bill)?;
        }

        let now = env.ledger().timestamp();
        let id: u64 = env.storage().instance().get(&DataKey::NextOverrideId).unwrap();
        env.storage().instance().set(&DataKey::NextOverrideId, &(id + 1));
        let request = OverrideRequest {
            id,
            requester,
            source_jar_id,
            target_jar_id,
            amount,
            note_hash,
            bill_receipt_hash,
            status: OverrideStatus::Pending,
            created_ts: now,
            expires_ts: now + OVERRIDE_LIFETIME_SECS,
        };
        save_override(&env, &request);
        extend_instance(&env);
        OverrideRequested {
            override_id: id,
            source_jar_id,
            target_jar_id,
            amount,
            expires_ts: request.expires_ts,
        }
        .publish(&env);
        Ok(id)
    }

    /// Executes a pending override exactly once. `approvers` is either
    /// `[owner]` (any tier) or both registered co-signers (Emergency-tier
    /// source jars only, within the jar's 30-day fast-lane cap). Order splits
    /// and the cap configuration are never changed by an override.
    pub fn approve_override(
        env: Env,
        override_id: u64,
        approvers: Vec<Address>,
    ) -> Result<(), VaultError> {
        let config = load_config(&env);
        ensure_not_frozen(&config)?;
        let mut request = load_override(&env, override_id)?;
        if request.status != OverrideStatus::Pending {
            return Err(VaultError::OverrideNotPending);
        }
        let now = env.ledger().timestamp();
        if now > request.expires_ts {
            return Err(VaultError::OverrideExpired);
        }
        let mut source = load_jar(&env, request.source_jar_id)?;
        let mut target = load_jar(&env, request.target_jar_id)?;

        let by_cosigners = match approvers.len() {
            1 if approvers.get_unchecked(0) == config.owner => {
                config.owner.require_auth();
                false
            }
            2 => {
                let first = approvers.get_unchecked(0);
                let second = approvers.get_unchecked(1);
                let cosigners = load_cosigners(&env);
                if first == second || !cosigners.contains(&first) || !cosigners.contains(&second)
                {
                    return Err(VaultError::InvalidApprovers);
                }
                if source.tier != TrustTier::Emergency {
                    return Err(VaultError::OwnerApprovalRequired);
                }
                first.require_auth();
                second.require_auth();
                true
            }
            _ => return Err(VaultError::InvalidApprovers),
        };

        if request.amount > source.balance {
            return Err(VaultError::InsufficientJarBalance);
        }
        if by_cosigners {
            if now >= source.fast_lane_window_start.saturating_add(FAST_LANE_WINDOW_SECS) {
                source.fast_lane_window_start = now;
                source.fast_lane_used = 0;
            }
            let used = source
                .fast_lane_used
                .checked_add(request.amount)
                .ok_or(VaultError::ArithmeticOverflow)?;
            if used > source.fast_lane_cap {
                return Err(VaultError::FastLaneCapExceeded);
            }
            source.fast_lane_used = used;
        }

        source.balance -= request.amount;
        target.balance = target
            .balance
            .checked_add(request.amount)
            .ok_or(VaultError::ArithmeticOverflow)?;
        save_jar(&env, &source);
        save_jar(&env, &target);
        request.status = OverrideStatus::Approved;
        save_override(&env, &request);
        extend_instance(&env);
        OverrideApproved {
            override_id,
            by_cosigners,
        }
        .publish(&env);
        Ok(())
    }

    /// Closes a pending override. After expiry anyone may mark it Expired
    /// (the keeper does); before expiry the owner or a co-signer may decline.
    pub fn decline_or_expire_override(
        env: Env,
        override_id: u64,
        decliner: Option<Address>,
    ) -> Result<OverrideStatus, VaultError> {
        let config = load_config(&env);
        let mut request = load_override(&env, override_id)?;
        if request.status != OverrideStatus::Pending {
            return Err(VaultError::OverrideNotPending);
        }
        let status = if env.ledger().timestamp() > request.expires_ts {
            OverrideExpired { override_id }.publish(&env);
            OverrideStatus::Expired
        } else {
            let decliner = decliner.ok_or(VaultError::OverrideNotExpired)?;
            if decliner != config.owner && !load_cosigners(&env).contains(&decliner) {
                return Err(VaultError::Unauthorized);
            }
            decliner.require_auth();
            OverrideDeclined { override_id }.publish(&env);
            OverrideStatus::Declined
        };
        request.status = status;
        save_override(&env, &request);
        extend_instance(&env);
        Ok(status)
    }

    // =====================================================================
    // Views
    // =====================================================================

    pub fn config(env: Env) -> VaultConfig {
        load_config(&env)
    }

    pub fn cosigners(env: Env) -> Vec<Address> {
        load_cosigners(&env)
    }

    pub fn jar(env: Env, jar_id: u64) -> Result<Jar, VaultError> {
        load_jar(&env, jar_id)
    }

    pub fn jars(env: Env) -> Vec<Jar> {
        let count: u64 = env.storage().instance().get(&DataKey::JarCount).unwrap();
        let mut jars = Vec::new(&env);
        for id in 1..=count {
            if let Ok(jar) = load_jar(&env, id) {
                jars.push_back(jar);
            }
        }
        jars
    }

    pub fn order(env: Env, order_id: u64) -> Result<Order, VaultError> {
        load_order(&env, order_id)
    }

    pub fn order_count(env: Env) -> u64 {
        let next: u64 = env.storage().instance().get(&DataKey::NextOrderId).unwrap();
        next - 1
    }

    pub fn receipt(env: Env, hash: BytesN<32>) -> Result<Receipt, VaultError> {
        load_receipt(&env, &hash)
    }

    pub fn override_request(env: Env, override_id: u64) -> Result<OverrideRequest, VaultError> {
        load_override(&env, override_id)
    }

    pub fn override_count(env: Env) -> u64 {
        let next: u64 = env.storage().instance().get(&DataKey::NextOverrideId).unwrap();
        next - 1
    }
}

// =========================================================================
// Internals
// =========================================================================

fn effective_rate(mid_rate: i128, spread_bps: u32) -> Result<i128, VaultError> {
    mid_rate
        .checked_mul(BPS_DENOMINATOR - i128::from(spread_bps))
        .map(|scaled| scaled / BPS_DENOMINATOR)
        .ok_or(VaultError::ArithmeticOverflow)
}

fn validate_splits(env: &Env, splits: &Vec<Split>) -> Result<(), VaultError> {
    if splits.is_empty() || splits.len() > MAX_SPLITS {
        return Err(VaultError::InvalidSplits);
    }
    let mut total: u32 = 0;
    let mut seen: Vec<u64> = Vec::new(env);
    for split in splits.iter() {
        if split.bps == 0 || seen.contains(split.jar_id) {
            return Err(VaultError::InvalidSplits);
        }
        load_jar(env, split.jar_id)?;
        seen.push_back(split.jar_id);
        total = total
            .checked_add(split.bps)
            .ok_or(VaultError::InvalidSplits)?;
    }
    if total != 10_000 {
        return Err(VaultError::InvalidSplits);
    }
    Ok(())
}

/// Credits each split's share of `total` (pesos) to its jar. Shares round
/// down; the last split receives the remainder, so the allocations always
/// sum to `total`.
fn allocate(env: &Env, order: &Order, total: i128) -> Result<Vec<Allocation>, VaultError> {
    let mut allocations = Vec::new(env);
    let mut remaining = total;
    let last = order.splits.len() - 1;
    for (index, split) in order.splits.iter().enumerate() {
        let share = if index as u32 == last {
            remaining
        } else {
            total
                .checked_mul(i128::from(split.bps))
                .ok_or(VaultError::ArithmeticOverflow)?
                / BPS_DENOMINATOR
        };
        remaining -= share;
        let mut jar = load_jar(env, split.jar_id)?;
        jar.balance = jar
            .balance
            .checked_add(share)
            .ok_or(VaultError::ArithmeticOverflow)?;
        save_jar(env, &jar);
        allocations.push_back(Allocation {
            jar_id: split.jar_id,
            amount: share,
        });
    }
    Ok(allocations)
}

fn ensure_not_frozen(config: &VaultConfig) -> Result<(), VaultError> {
    if config.frozen {
        Err(VaultError::Frozen)
    } else {
        Ok(())
    }
}

/// A jar that pays the vault itself could never be claimed.
fn ensure_payable(env: &Env, recipient: &Address) -> Result<(), VaultError> {
    if *recipient == env.current_contract_address() {
        Err(VaultError::InvalidConfig)
    } else {
        Ok(())
    }
}

fn load_escrowed(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::Escrowed)
        .unwrap_or(0)
}

fn add_escrow(env: &Env, delta: i128) -> Result<(), VaultError> {
    let next = load_escrowed(env)
        .checked_add(delta)
        .filter(|total| *total >= 0)
        .ok_or(VaultError::ArithmeticOverflow)?;
    env.storage().instance().set(&DataKey::Escrowed, &next);
    Ok(())
}

fn token<'a>(env: &'a Env, config: &VaultConfig) -> TokenClient<'a> {
    TokenClient::new(env, &config.token)
}

fn pesos<'a>(env: &'a Env, config: &VaultConfig) -> TokenClient<'a> {
    TokenClient::new(env, &config.peso_token)
}

fn load_config(env: &Env) -> VaultConfig {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn load_cosigners(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&DataKey::Cosigners)
        .unwrap_or_else(|| Vec::new(env))
}

/// With the post-quantum lock on, the guardian must also authorize the call.
fn require_pq_guardian(env: &Env) {
    if let Some(guardian) = env.storage().instance().get::<_, Address>(&DataKey::PqGuardian) {
        guardian.require_auth();
    }
}

fn extend_instance(env: &Env) {
    let vault = env.current_contract_address();
    let deployer = env.deployer();
    deployer.extend_ttl_for_contract_instance(vault.clone(), TTL_THRESHOLD, TTL_EXTEND_TO);
    deployer.extend_ttl_for_code(vault, CODE_TTL_THRESHOLD, CODE_TTL_EXTEND_TO);
}

fn persist<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey, value: &V) {
    let storage = env.storage().persistent();
    storage.set(key, value);
    storage.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn load_persistent<V: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(
    env: &Env,
    key: &DataKey,
) -> Option<V> {
    let storage = env.storage().persistent();
    let value = storage.get(key);
    if value.is_some() {
        storage.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
    }
    value
}

fn save_jar(env: &Env, jar: &Jar) {
    persist(env, &DataKey::Jar(jar.id), jar);
}

fn load_jar(env: &Env, jar_id: u64) -> Result<Jar, VaultError> {
    load_persistent(env, &DataKey::Jar(jar_id)).ok_or(VaultError::JarNotFound)
}

fn save_order(env: &Env, order: &Order) {
    persist(env, &DataKey::Order(order.id), order);
}

fn load_order(env: &Env, order_id: u64) -> Result<Order, VaultError> {
    load_persistent(env, &DataKey::Order(order_id)).ok_or(VaultError::OrderNotFound)
}

fn save_receipt(env: &Env, receipt: &Receipt) {
    persist(env, &DataKey::Receipt(receipt.hash.clone()), receipt);
}

fn load_receipt(env: &Env, hash: &BytesN<32>) -> Result<Receipt, VaultError> {
    load_persistent(env, &DataKey::Receipt(hash.clone())).ok_or(VaultError::ReceiptNotFound)
}

fn save_override(env: &Env, request: &OverrideRequest) {
    persist(env, &DataKey::Override(request.id), request);
}

fn load_override(env: &Env, override_id: u64) -> Result<OverrideRequest, VaultError> {
    load_persistent(env, &DataKey::Override(override_id)).ok_or(VaultError::OverrideNotFound)
}
