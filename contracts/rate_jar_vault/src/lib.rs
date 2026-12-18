//! rate_jar_vault — target-rate padala vault with CAP-84 muxed jar slots.
//!
//! Phase 1 scaffold only. Phase 2 adds jars, orders, receipts, overrides and
//! emergency controls.
#![no_std]

use soroban_sdk::{contract, contractimpl, Env};

#[contract]
pub struct RateJarVault;

#[contractimpl]
impl RateJarVault {
    /// Interface version, bumped when the public API changes.
    pub fn version(_env: Env) -> u32 {
        1
    }
}

#[cfg(test)]
mod test {
    use super::*;

    #[test]
    fn reports_version() {
        let env = Env::default();
        let id = env.register(RateJarVault, ());
        let client = RateJarVaultClient::new(&env, &id);
        assert_eq!(client.version(), 1);
    }
}
