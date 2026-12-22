//! # pq_guardian
//!
//! A post-quantum second key for one `rate_jar_vault` (CAP-87, Protocol 30).
//!
//! The guardian is a minimal contract account holding one ML-DSA-65 public
//! key. When a vault owner turns the post-quantum lock on, the vault calls
//! `guardian.require_auth()` next to `owner.require_auth()` before it adds a
//! jar, changes a jar's payout address or lifts a freeze. The host then runs this
//! contract's `__check_auth`, which verifies an ML-DSA-65 signature over the
//! authorization payload with `verify_sig_ml_dsa_65`.
//!
//! The guardian authorizes nothing else: every auth context must be a call to
//! its own vault, to one of the four lock-protected functions. A stolen
//! guardian key alone therefore can't move money, and a stolen Ed25519 owner
//! key alone can't redirect payouts while the lock is on.
//!
//! Only these authorizations are post-quantum. Transaction envelopes, the fee
//! payer and the owner's own key still sign with Ed25519 (Protocol 30 does not
//! change network-level signatures).
#![no_std]

#[cfg(test)]
mod test;

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    Address, Bytes, BytesN, Env, Symbol, Vec,
};

/// Size in bytes of an encoded ML-DSA-65 public key (FIPS 204).
pub const PUBLIC_KEY_LEN: usize = 1952;
/// Size in bytes of an encoded ML-DSA-65 signature (FIPS 204).
pub const SIGNATURE_LEN: usize = 3309;
/// FIPS 204 context string: binds signatures to this app, so a RateJar
/// guardian signature never verifies in another ML-DSA account and vice versa.
pub const CONTEXT: &[u8] = b"ratejar-pq-lock/v1";

/// The only vault functions a guardian signature can authorize.
pub const LOCK_PROTECTED: [&str; 4] =
    ["create_jar", "set_jar_recipient", "emergency_freeze", "set_pq_guardian"];

const DAY_IN_LEDGERS: u32 = 17_280;
// Matches the vault: the lock is used rarely, so keep it alive for long.
const INSTANCE_TTL_THRESHOLD: u32 = 100 * DAY_IN_LEDGERS;
const INSTANCE_TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;
// The WASM is shared by every guardian and restores automatically if archived.
const CODE_TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
const CODE_TTL_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Vault,
    PublicKey,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum GuardianError {
    /// The guardian was asked to authorize something other than a
    /// lock-protected call on its own vault.
    NotLockProtected = 200,
}

#[contract]
pub struct PqGuardian;

#[contractimpl]
impl PqGuardian {
    /// Runs once, at deployment: binds the guardian to one vault and key.
    pub fn __constructor(env: Env, vault: Address, public_key: BytesN<PUBLIC_KEY_LEN>) {
        env.storage().instance().set(&DataKey::Vault, &vault);
        env.storage().instance().set(&DataKey::PublicKey, &public_key);
        extend_instance(&env);
    }

    pub fn vault(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Vault).unwrap()
    }

    /// SHA-256 of the ML-DSA-65 public key, for display and comparison.
    pub fn key_hash(env: Env) -> BytesN<32> {
        let key: BytesN<PUBLIC_KEY_LEN> = env.storage().instance().get(&DataKey::PublicKey).unwrap();
        env.crypto().sha256(&key.into()).to_bytes()
    }
}

#[contractimpl]
impl CustomAccountInterface for PqGuardian {
    type Signature = BytesN<SIGNATURE_LEN>;
    type Error = GuardianError;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: Self::Signature,
        auth_contexts: Vec<Context>,
    ) -> Result<(), GuardianError> {
        let vault: Address = env.storage().instance().get(&DataKey::Vault).unwrap();
        for context in auth_contexts.iter() {
            match context {
                Context::Contract(call) if call.contract == vault && is_lock_protected(&env, &call.fn_name) => {}
                _ => return Err(GuardianError::NotLockProtected),
            }
        }

        let public_key: BytesN<PUBLIC_KEY_LEN> = env.storage().instance().get(&DataKey::PublicKey).unwrap();
        // Traps with Error(Crypto, InvalidInput) if the signature is not valid.
        env.crypto().ml_dsa_65_verify(
            &public_key,
            &signature_payload.into(),
            &signature,
            &Bytes::from_slice(&env, CONTEXT),
        );
        extend_instance(&env);
        Ok(())
    }
}

fn is_lock_protected(env: &Env, fn_name: &Symbol) -> bool {
    LOCK_PROTECTED.iter().any(|name| *fn_name == Symbol::new(env, name))
}

fn extend_instance(env: &Env) {
    let guardian = env.current_contract_address();
    let deployer = env.deployer();
    deployer.extend_ttl_for_contract_instance(guardian.clone(), INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    deployer.extend_ttl_for_code(guardian, CODE_TTL_THRESHOLD, CODE_TTL_EXTEND_TO);
}
