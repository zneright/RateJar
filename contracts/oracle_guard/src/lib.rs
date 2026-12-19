//! # oracle_guard
//!
//! Fail-closed USD/PHP price guard for RateJar.
//!
//! The guard aggregates any mix of two source kinds:
//!
//! * [`Source::Sep40`] — a SEP-40 oracle such as Reflector, read with `lastprice`.
//! * [`Source::SignedRelay`] — an off-chain FX relay that pushes Ed25519-signed
//!   prices with [`OracleGuard::submit_relay_price`].
//!
//! [`OracleGuard::get_validated_rate`] returns the median of every fresh source,
//! or an error. It never returns a "best effort" price: too few fresh sources,
//! sources that disagree, a jump that is too large versus the last accepted
//! rate, or a rate outside the sanity band all fail closed.
//!
//! ## Units
//!
//! Every rate the guard returns is **PHP per 1 USD, scaled by 10^7**
//! ([`RATE_SCALE`]), e.g. ₱58.50 = `585_000_000`.
//!
//! All timestamps are **Unix seconds**. Protocol 30 (CAP-88) adds millisecond
//! close times to ledger headers, but contracts still read whole seconds through
//! `env.ledger().timestamp()`, and Reflector timestamps are in seconds too.
#![no_std]

mod sep40;
#[cfg(test)]
mod test;

use sep40::{Asset, Sep40Client};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    xdr::ToXdr, Address, Bytes, BytesN, Env, Symbol, Vec,
};

/// Fixed-point scale of every rate: 7 decimals.
pub const RATE_SCALE: i128 = 10_000_000;
const RATE_DECIMALS: u32 = 7;
const BPS_DENOMINATOR: i128 = 10_000;
/// Hard cap on configured sources, to keep `get_validated_rate` cheap.
const MAX_SOURCES: u32 = 5;
/// Relay prices may be at most this far ahead of the ledger clock.
const MAX_FUTURE_SKEW_SECS: u64 = 60;
/// Domain separator for relay signatures.
const RELAY_DOMAIN: &[u8] = b"RATEJAR-FX-V1";

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
const INSTANCE_TTL_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;

/// Errors are numbered from 100 so they never collide with `rate_jar_vault`
/// errors (1–99) when they surface through a cross-contract call.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum GuardError {
    InvalidConfig = 100,
    NoSources = 101,
    TooManySources = 102,
    DuplicateSource = 103,
    UnknownSource = 104,
    InsufficientSources = 105,
    StalePrice = 106,
    InvalidPrice = 107,
    OracleDeviationTooHigh = 108,
    OracleJumpTooHigh = 109,
    RateOutOfBounds = 110,
    UnknownRelay = 111,
    RelayReplay = 112,
    RelayTimestampInFuture = 113,
    ArithmeticOverflow = 114,
}

/// One price source.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Source {
    /// A SEP-40 oracle. `asset` is the ticker passed as `Asset::Other`,
    /// `decimals` the oracle's price decimals, and `invert` is true when the
    /// oracle quotes USD per PHP (Reflector's convention) instead of PHP per USD.
    Sep40(Sep40Source),
    /// An Ed25519 key whose signed prices are pushed by an off-chain relay.
    SignedRelay(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sep40Source {
    pub oracle: Address,
    pub asset: Symbol,
    pub decimals: u32,
    pub invert: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardConfig {
    /// A source older than this many seconds is ignored.
    pub max_staleness_secs: u64,
    /// Every fresh source must be within this many bps of the median.
    pub max_deviation_bps: u32,
    /// The median may move at most this many bps from the last accepted rate.
    pub max_jump_bps: u32,
    /// Minimum number of fresh sources needed to produce a rate.
    pub min_sources: u32,
    /// Sanity band for the final rate, inclusive, scaled by `RATE_SCALE`.
    pub min_rate: i128,
    pub max_rate: i128,
}

/// A price as recorded for a signed relay key.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RelayPrice {
    pub rate: i128,
    pub timestamp: u64,
}

/// The result of a successful validation.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RateQuote {
    /// Median PHP per USD, scaled by `RATE_SCALE`.
    pub rate: i128,
    /// Oldest timestamp among the sources that contributed.
    pub timestamp: u64,
    /// Number of fresh sources used for the median.
    pub sources_used: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Config,
    Sources,
    LastAccepted,
    Relay(BytesN<32>),
}

#[contractevent(topics = ["guard", "rate"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RateAccepted {
    pub rate: i128,
    pub timestamp: u64,
    pub sources_used: u32,
}

#[contractevent(topics = ["guard", "relay"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RelayPriceSubmitted {
    #[topic]
    pub pubkey: BytesN<32>,
    pub rate: i128,
    pub timestamp: u64,
}

#[contract]
pub struct OracleGuard;

#[contractimpl]
impl OracleGuard {
    /// Runs exactly once, at deployment, so there is no separate `init` that
    /// could be front-run or called twice.
    pub fn __constructor(env: Env, admin: Address, config: GuardConfig) {
        validate_config(&env, &config);
        let storage = env.storage().instance();
        storage.set(&DataKey::Admin, &admin);
        storage.set(&DataKey::Config, &config);
        storage.set(&DataKey::Sources, &Vec::<Source>::new(&env));
        extend_instance(&env);
    }

    // ----- Admin ---------------------------------------------------------

    pub fn set_config(env: Env, config: GuardConfig) {
        require_admin(&env);
        validate_config(&env, &config);
        env.storage().instance().set(&DataKey::Config, &config);
        extend_instance(&env);
    }

    pub fn add_source(env: Env, source: Source) -> Result<(), GuardError> {
        require_admin(&env);
        if let Source::Sep40(s) = &source {
            if s.decimals > 18 {
                return Err(GuardError::InvalidConfig);
            }
        }
        let mut sources = load_sources(&env);
        if sources.contains(&source) {
            return Err(GuardError::DuplicateSource);
        }
        if sources.len() >= MAX_SOURCES {
            return Err(GuardError::TooManySources);
        }
        sources.push_back(source);
        env.storage().instance().set(&DataKey::Sources, &sources);
        extend_instance(&env);
        Ok(())
    }

    pub fn remove_source(env: Env, source: Source) -> Result<(), GuardError> {
        require_admin(&env);
        let mut sources = load_sources(&env);
        let index = sources
            .first_index_of(&source)
            .ok_or(GuardError::UnknownSource)?;
        sources.remove(index);
        env.storage().instance().set(&DataKey::Sources, &sources);
        extend_instance(&env);
        Ok(())
    }

    /// Seeds or resets the reference rate used by the max-jump check.
    pub fn set_anchor_rate(env: Env, rate: i128) -> Result<(), GuardError> {
        require_admin(&env);
        let config = load_config(&env);
        if rate < config.min_rate || rate > config.max_rate {
            return Err(GuardError::RateOutOfBounds);
        }
        let quote = RateQuote {
            rate,
            timestamp: env.ledger().timestamp(),
            sources_used: 0,
        };
        env.storage().instance().set(&DataKey::LastAccepted, &quote);
        extend_instance(&env);
        Ok(())
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        require_admin(&env);
        new_admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &new_admin);
        extend_instance(&env);
    }

    // ----- Signed relay --------------------------------------------------

    /// Records a signed relay price. Anyone may submit it (the server's keeper
    /// usually does): the Ed25519 signature is what authorizes the price.
    ///
    /// Signed message, byte for byte:
    /// `"RATEJAR-FX-V1" ‖ network_id (32) ‖ guard_address.to_xdr() ‖
    ///  rate (i128, big-endian, 16) ‖ timestamp (u64, big-endian, 8)`.
    ///
    /// An invalid signature traps the host (`ed25519_verify` cannot return an
    /// error), which still fails closed.
    pub fn submit_relay_price(
        env: Env,
        pubkey: BytesN<32>,
        rate: i128,
        timestamp: u64,
        signature: BytesN<64>,
    ) -> Result<(), GuardError> {
        let relay = Source::SignedRelay(pubkey.clone());
        if !load_sources(&env).contains(&relay) {
            return Err(GuardError::UnknownRelay);
        }
        if rate <= 0 {
            return Err(GuardError::InvalidPrice);
        }
        let now = env.ledger().timestamp();
        if timestamp > now.saturating_add(MAX_FUTURE_SKEW_SECS) {
            return Err(GuardError::RelayTimestampInFuture);
        }
        let key = DataKey::Relay(pubkey.clone());
        let previous: Option<RelayPrice> = env.storage().persistent().get(&key);
        if let Some(prev) = previous {
            if timestamp <= prev.timestamp {
                return Err(GuardError::RelayReplay);
            }
        }

        let message = relay_message(&env, rate, timestamp);
        env.crypto().ed25519_verify(&pubkey, &message, &signature);

        env.storage()
            .persistent()
            .set(&key, &RelayPrice { rate, timestamp });
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        extend_instance(&env);
        RelayPriceSubmitted {
            pubkey,
            rate,
            timestamp,
        }
        .publish(&env);
        Ok(())
    }

    /// The exact bytes a relay must sign for `rate` and `timestamp`.
    pub fn relay_payload(env: Env, rate: i128, timestamp: u64) -> Bytes {
        relay_message(&env, rate, timestamp)
    }

    // ----- Validation ----------------------------------------------------

    /// Validates the current rate and, on success, records it as the new
    /// anchor for the max-jump check. Permissionless: it can only ever store
    /// a rate that passed every check.
    pub fn get_validated_rate(env: Env) -> Result<RateQuote, GuardError> {
        let quote = compute_quote(&env)?;
        env.storage().instance().set(&DataKey::LastAccepted, &quote);
        extend_instance(&env);
        RateAccepted {
            rate: quote.rate,
            timestamp: quote.timestamp,
            sources_used: quote.sources_used,
        }
        .publish(&env);
        Ok(quote)
    }

    /// Same checks as `get_validated_rate`, without updating the anchor.
    pub fn peek_validated_rate(env: Env) -> Result<RateQuote, GuardError> {
        compute_quote(&env)
    }

    // ----- Views ---------------------------------------------------------

    pub fn config(env: Env) -> GuardConfig {
        load_config(&env)
    }

    pub fn sources(env: Env) -> Vec<Source> {
        load_sources(&env)
    }

    pub fn last_accepted(env: Env) -> Option<RateQuote> {
        env.storage().instance().get(&DataKey::LastAccepted)
    }

    pub fn relay_price(env: Env, pubkey: BytesN<32>) -> Option<RelayPrice> {
        env.storage().persistent().get(&DataKey::Relay(pubkey))
    }

    pub fn admin(env: Env) -> Address {
        load_admin(&env)
    }
}

// ----- Internals ----------------------------------------------------------

fn compute_quote(env: &Env) -> Result<RateQuote, GuardError> {
    let config = load_config(env);
    let sources = load_sources(env);
    if sources.is_empty() {
        return Err(GuardError::NoSources);
    }

    let now = env.ledger().timestamp();
    let mut rates: Vec<i128> = Vec::new(env);
    let mut oldest = u64::MAX;
    let mut saw_stale = false;

    for source in sources.iter() {
        // A source that is missing, unreadable or invalid simply does not count.
        let Some(price) = read_source(env, &source)? else {
            continue;
        };
        if price.timestamp > now.saturating_add(MAX_FUTURE_SKEW_SECS) {
            continue;
        }
        if now.saturating_sub(price.timestamp) > config.max_staleness_secs {
            saw_stale = true;
            continue;
        }
        rates.push_back(price.rate);
        oldest = oldest.min(price.timestamp);
    }

    if rates.len() < config.min_sources {
        return Err(if saw_stale {
            GuardError::StalePrice
        } else {
            GuardError::InsufficientSources
        });
    }

    let median = median(env, &rates)?;

    for rate in rates.iter() {
        if deviation_bps(rate, median)? > i128::from(config.max_deviation_bps) {
            return Err(GuardError::OracleDeviationTooHigh);
        }
    }

    if median < config.min_rate || median > config.max_rate {
        return Err(GuardError::RateOutOfBounds);
    }

    let anchor: Option<RateQuote> = env.storage().instance().get(&DataKey::LastAccepted);
    if let Some(anchor) = anchor {
        if deviation_bps(median, anchor.rate)? > i128::from(config.max_jump_bps) {
            return Err(GuardError::OracleJumpTooHigh);
        }
    }

    Ok(RateQuote {
        rate: median,
        timestamp: oldest,
        sources_used: rates.len(),
    })
}

/// Reads one source and normalizes it to PHP per USD at `RATE_SCALE`.
/// `Ok(None)` means "this source has nothing usable right now".
fn read_source(env: &Env, source: &Source) -> Result<Option<RelayPrice>, GuardError> {
    match source {
        Source::SignedRelay(pubkey) => Ok(env
            .storage()
            .persistent()
            .get(&DataKey::Relay(pubkey.clone()))),
        Source::Sep40(s) => {
            let client = Sep40Client::new(env, &s.oracle);
            let price = match client.try_lastprice(&Asset::Other(s.asset.clone())) {
                Ok(Ok(Some(price))) => price,
                // None, a decode failure or a trapped oracle call: not usable.
                _ => return Ok(None),
            };
            if price.price <= 0 {
                return Ok(None);
            }
            let rate = if s.invert {
                invert_price(price.price, s.decimals)?
            } else {
                rescale(price.price, s.decimals)?
            };
            Ok(Some(RelayPrice {
                rate,
                timestamp: price.timestamp,
            }))
        }
    }
}

/// `price` is USD per PHP with `decimals` decimals; returns PHP per USD at 7
/// decimals: `10^(decimals + 7) / price`.
fn invert_price(price: i128, decimals: u32) -> Result<i128, GuardError> {
    let numerator = 10_i128
        .checked_pow(decimals + RATE_DECIMALS)
        .ok_or(GuardError::ArithmeticOverflow)?;
    let rate = numerator
        .checked_div(price)
        .ok_or(GuardError::ArithmeticOverflow)?;
    if rate <= 0 {
        return Err(GuardError::InvalidPrice);
    }
    Ok(rate)
}

fn rescale(price: i128, decimals: u32) -> Result<i128, GuardError> {
    let rate = if decimals >= RATE_DECIMALS {
        let divisor = 10_i128
            .checked_pow(decimals - RATE_DECIMALS)
            .ok_or(GuardError::ArithmeticOverflow)?;
        price / divisor
    } else {
        let factor = 10_i128
            .checked_pow(RATE_DECIMALS - decimals)
            .ok_or(GuardError::ArithmeticOverflow)?;
        price
            .checked_mul(factor)
            .ok_or(GuardError::ArithmeticOverflow)?
    };
    if rate <= 0 {
        return Err(GuardError::InvalidPrice);
    }
    Ok(rate)
}

/// Median of a small, non-empty vector (insertion sort; at most 5 items).
fn median(env: &Env, values: &Vec<i128>) -> Result<i128, GuardError> {
    let mut sorted: Vec<i128> = Vec::new(env);
    for value in values.iter() {
        let mut index = sorted.len();
        while index > 0 && sorted.get_unchecked(index - 1) > value {
            index -= 1;
        }
        sorted.insert(index, value);
    }
    let len = sorted.len();
    if len == 0 {
        return Err(GuardError::InsufficientSources);
    }
    let mid = len / 2;
    if len % 2 == 1 {
        Ok(sorted.get_unchecked(mid))
    } else {
        let low = sorted.get_unchecked(mid - 1);
        let high = sorted.get_unchecked(mid);
        // low + (high - low) / 2 avoids overflowing on the sum.
        Ok(low + (high - low) / 2)
    }
}

/// |value - reference| in basis points of `reference`.
fn deviation_bps(value: i128, reference: i128) -> Result<i128, GuardError> {
    if reference <= 0 {
        return Err(GuardError::InvalidPrice);
    }
    let diff = (value - reference).abs();
    diff.checked_mul(BPS_DENOMINATOR)
        .map(|scaled| scaled / reference)
        .ok_or(GuardError::ArithmeticOverflow)
}

fn relay_message(env: &Env, rate: i128, timestamp: u64) -> Bytes {
    let mut message = Bytes::from_slice(env, RELAY_DOMAIN);
    message.append(&env.ledger().network_id().into());
    message.append(&env.current_contract_address().to_xdr(env));
    message.extend_from_array(&rate.to_be_bytes());
    message.extend_from_array(&timestamp.to_be_bytes());
    message
}

fn validate_config(env: &Env, config: &GuardConfig) {
    let valid = config.max_staleness_secs > 0
        && config.min_sources > 0
        && config.min_sources <= MAX_SOURCES
        && config.max_deviation_bps > 0
        && config.max_deviation_bps <= 10_000
        && config.max_jump_bps > 0
        && config.max_jump_bps <= 10_000
        && config.min_rate > 0
        && config.max_rate > config.min_rate;
    if !valid {
        panic_with_error!(env, GuardError::InvalidConfig);
    }
}

fn require_admin(env: &Env) {
    load_admin(env).require_auth();
}

fn load_admin(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Admin).unwrap()
}

fn load_config(env: &Env) -> GuardConfig {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn load_sources(env: &Env) -> Vec<Source> {
    env.storage()
        .instance()
        .get(&DataKey::Sources)
        .unwrap_or_else(|| Vec::new(env))
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}
