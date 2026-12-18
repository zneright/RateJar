//! oracle_guard — fail-closed USD/PHP price guard.
//!
//! Phase 1 scaffold only. Phase 2 adds the SEP-40 (Reflector) and Ed25519
//! signed-relay sources, median, staleness, deviation and max-jump checks.
#![no_std]

use soroban_sdk::{contract, contractimpl, Env};

#[contract]
pub struct OracleGuard;

#[contractimpl]
impl OracleGuard {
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
        let id = env.register(OracleGuard, ());
        let client = OracleGuardClient::new(&env, &id);
        assert_eq!(client.version(), 1);
    }
}
