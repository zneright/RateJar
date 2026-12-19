//! The part of `oracle_guard`'s interface the vault calls.
//!
//! These types mirror `oracle_guard` exactly (same names, fields and error
//! codes), so values decode across the cross-contract call without linking
//! the guard crate into the vault's WASM.

use soroban_sdk::{contractclient, contracterror, contracttype, Env};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RateQuote {
    pub rate: i128,
    pub timestamp: u64,
    pub sources_used: u32,
}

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

#[allow(dead_code)]
#[contractclient(name = "OracleGuardClient")]
pub trait OracleGuardInterface {
    fn get_validated_rate(env: Env) -> Result<RateQuote, GuardError>;
}
