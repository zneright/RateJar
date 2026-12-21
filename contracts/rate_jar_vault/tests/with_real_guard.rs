//! End-to-end: rate_jar_vault calling the real oracle_guard, fed by two
//! Ed25519-signed relays.

use ed25519_dalek::{Signer, SigningKey};
use oracle_guard::{GuardConfig, OracleGuard, OracleGuardClient, Source};
use rate_jar_vault::{
    DeadlineFallback, GuardError, JarKind, OrderStatus, RateJarVault, RateJarVaultClient, Split,
    TrustTier,
};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    vec, Address, BytesN, Env, InvokeError,
};

const NOW: u64 = 1_800_000_000;
const USDC: i128 = 10_000_000;

fn php(centavos: i128) -> i128 {
    centavos * 100_000
}

fn push(env: &Env, guard: &OracleGuardClient, key: &SigningKey, rate: i128, ts: u64) {
    let payload = guard.relay_payload(&rate, &ts);
    let mut buf = std::vec![0u8; payload.len() as usize];
    payload.copy_into_slice(&mut buf);
    let sig = BytesN::from_array(env, &key.sign(&buf).to_bytes());
    let pubkey = BytesN::from_array(env, &key.verifying_key().to_bytes());
    guard.submit_relay_price(&pubkey, &rate, &ts, &sig);
}

#[test]
fn spike_is_blocked_then_target_hit_settles() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);

    let admin = Address::generate(&env);
    let owner = Address::generate(&env);
    let family = Address::generate(&env);

    let guard_id = env.register(
        OracleGuard,
        (
            admin,
            GuardConfig {
                max_staleness_secs: 900,
                max_deviation_bps: 150,
                max_jump_bps: 1_500,
                min_sources: 2,
                min_rate: php(3000),
                max_rate: php(12000),
            },
        ),
    );
    let guard = OracleGuardClient::new(&env, &guard_id);
    let relay_a = SigningKey::from_bytes(&[1; 32]);
    let relay_b = SigningKey::from_bytes(&[2; 32]);
    for key in [&relay_a, &relay_b] {
        guard.add_source(&Source::SignedRelay(BytesN::from_array(
            &env,
            &key.verifying_key().to_bytes(),
        )));
    }
    guard.set_anchor_rate(&php(5850));

    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    StellarAssetClient::new(&env, &sac.address()).mint(&owner, &(1_000 * USDC));
    // FX partner with pesos, letting the vault draw them at settlement.
    let peso_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let partner = Address::generate(&env);
    StellarAssetClient::new(&env, &peso_sac.address()).mint(&partner, &(1_000_000 * USDC));
    let vault_id = env.register(
        RateJarVault,
        (
            owner.clone(),
            sac.address(),
            peso_sac.address(),
            partner.clone(),
            guard_id,
            Address::generate(&env),
        ),
    );
    let vault = RateJarVaultClient::new(&env, &vault_id);
    soroban_sdk::token::TokenClient::new(&env, &peso_sac.address()).approve(
        &partner,
        &vault_id,
        &(1_000_000 * USDC),
        &(env.ledger().sequence() + 100_000),
    );
    let groceries = vault.create_jar(&JarKind::Groceries, &TrustTier::Everyday, &family, &0);
    let tuition = vault.create_jar(&JarKind::Tuition, &TrustTier::Locked, &family, &0);

    let order_id = vault.create_order(
        &(100 * USDC),
        &php(6455),
        &100,
        &php(6350),
        &vec![
            &env,
            Split { jar_id: groceries, bps: 6_000 },
            Split { jar_id: tuition, bps: 4_000 },
        ],
        &(NOW + 86_400),
        &DeadlineFallback::Refund,
        &BytesN::from_array(&env, &[0xA7; 32]),
    );

    // ₱95.00 glitch on both relays: 62% above the ₱58.50 anchor.
    push(&env, &guard, &relay_a, php(9500), NOW);
    push(&env, &guard, &relay_b, php(9500), NOW);
    let blocked = vault.try_trigger_order(&order_id);
    assert_eq!(
        blocked.err(),
        Some(Err(InvokeError::Contract(GuardError::OracleJumpTooHigh as u32)))
    );
    assert_eq!(vault.order(&order_id).status, OrderStatus::Pending);

    // Real move to ₱64.55 (10.3% above anchor, inside the 15% jump band).
    push(&env, &guard, &relay_a, php(6450), NOW + 1);
    push(&env, &guard, &relay_b, php(6460), NOW + 1);
    assert_eq!(vault.trigger_order(&order_id), OrderStatus::Settled);
    assert_eq!(vault.order(&order_id).settled_rate, php(6455));
    // $100 at ₱63.9045 effective = ₱6,390.45, split 60/40 in pesos.
    assert_eq!(vault.order(&order_id).peso_amount, 63_904_500_000);
    assert_eq!(vault.jar(&groceries).balance, 38_342_700_000);
    assert_eq!(vault.jar(&tuition).balance, 25_561_800_000);
    assert_eq!(guard.last_accepted().unwrap().rate, php(6455));
}
