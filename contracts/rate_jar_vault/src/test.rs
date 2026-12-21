extern crate std;

use super::*;
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger, MuxedAddress as _},
    token::StellarAssetClient,
    vec, Address, BytesN, Env, InvokeError, MuxedAddress,
};

// ----- Mock oracle_guard ---------------------------------------------------

#[contracttype]
enum MockKey {
    Rate,
    GuardErr,
}

/// Returns whatever rate or guard error the test configured.
#[contract]
pub struct MockGuard;

#[contractimpl]
impl MockGuard {
    pub fn set_rate(env: Env, rate: i128) {
        env.storage().instance().set(&MockKey::Rate, &rate);
        env.storage().instance().remove(&MockKey::GuardErr);
    }

    pub fn set_error(env: Env, error: GuardError) {
        env.storage().instance().set(&MockKey::GuardErr, &(error as u32));
    }

    pub fn get_validated_rate(env: Env) -> Result<RateQuote, GuardError> {
        if let Some(code) = env.storage().instance().get::<_, u32>(&MockKey::GuardErr) {
            return Err(match code {
                106 => GuardError::StalePrice,
                109 => GuardError::OracleJumpTooHigh,
                _ => GuardError::InsufficientSources,
            });
        }
        Ok(RateQuote {
            rate: env.storage().instance().get(&MockKey::Rate).unwrap(),
            timestamp: env.ledger().timestamp(),
            sources_used: 2,
        })
    }
}

// ----- Fixture -------------------------------------------------------------

const NOW: u64 = 1_800_000_000;
const HOUR: u64 = 3_600;
const USDC: i128 = 10_000_000; // 7 decimals
const PESO: i128 = 10_000_000; // 7 decimals

fn php(centavos: i128) -> i128 {
    centavos * 100_000 // ₱64.55 -> php(6455) = 645_500_000
}

struct Jars {
    groceries: u64,
    tuition: u64,
    utilities: u64,
    emergency: u64,
}

struct T<'a> {
    env: Env,
    vault_id: Address,
    vault: RateJarVaultClient<'a>,
    guard: MockGuardClient<'a>,
    usdc: soroban_sdk::token::TokenClient<'a>,
    peso: soroban_sdk::token::TokenClient<'a>,
    partner: Address,
    owner: Address,
    family: Address,
    cosigner_a: Address,
    cosigner_b: Address,
    recorder: Address,
    jars: Jars,
}

fn setup() -> T<'static> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);

    let owner = Address::generate(&env);
    let family = Address::generate(&env);
    let cosigner_a = Address::generate(&env);
    let cosigner_b = Address::generate(&env);
    let recorder = Address::generate(&env);

    let issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(issuer);
    StellarAssetClient::new(&env, &sac.address()).mint(&owner, &(10_000 * USDC));
    let usdc = soroban_sdk::token::TokenClient::new(&env, &sac.address());

    // Peso token; the FX partner holds plenty and the owner a little (for
    // direct jar deposits).
    let peso_issuer = Address::generate(&env);
    let peso_sac = env.register_stellar_asset_contract_v2(peso_issuer);
    let partner = Address::generate(&env);
    StellarAssetClient::new(&env, &peso_sac.address()).mint(&partner, &(10_000_000 * PESO));
    StellarAssetClient::new(&env, &peso_sac.address()).mint(&owner, &(10_000 * PESO));
    let peso = soroban_sdk::token::TokenClient::new(&env, &peso_sac.address());

    let guard_id = env.register(MockGuard, ());
    let guard = MockGuardClient::new(&env, &guard_id);
    guard.set_rate(&php(5850));

    let vault_id = env.register(
        RateJarVault,
        (
            owner.clone(),
            sac.address(),
            peso_sac.address(),
            partner.clone(),
            guard_id.clone(),
            recorder.clone(),
        ),
    );
    let vault = RateJarVaultClient::new(&env, &vault_id);
    let expires = env.ledger().sequence() + 100_000;
    peso.approve(&partner, &vault_id, &(10_000_000 * PESO), &expires);

    let groceries = vault.create_jar(&JarKind::Groceries, &TrustTier::Everyday, &family, &0);
    let tuition = vault.create_jar(&JarKind::Tuition, &TrustTier::Locked, &family, &0);
    let utilities = vault.create_jar(&JarKind::Utilities, &TrustTier::Everyday, &family, &0);
    // ₱2,000/month fast lane ≈ $34 at ₱58.50
    let emergency = vault.create_jar(
        &JarKind::Emergency,
        &TrustTier::Emergency,
        &family,
        &(34 * USDC),
    );
    vault.set_emergency_cosigners(&vec![&env, cosigner_a.clone(), cosigner_b.clone()]);

    T {
        env,
        vault_id,
        vault,
        guard,
        usdc,
        peso,
        partner,
        owner,
        family,
        cosigner_a,
        cosigner_b,
        recorder,
        jars: Jars {
            groceries,
            tuition,
            utilities,
            emergency,
        },
    }
}

fn hash(env: &Env, seed: u8) -> BytesN<32> {
    BytesN::from_array(env, &[seed; 32])
}

impl T<'_> {
    fn splits(&self) -> Vec<Split> {
        vec![
            &self.env,
            Split { jar_id: self.jars.groceries, bps: 4_000 },
            Split { jar_id: self.jars.tuition, bps: 3_000 },
            Split { jar_id: self.jars.utilities, bps: 2_000 },
            Split { jar_id: self.jars.emergency, bps: 1_000 },
        ]
    }

    /// $200 order targeting ₱64.55 mid-market, 1% spread, floor ₱63.50.
    fn order(&self, fallback: DeadlineFallback) -> u64 {
        self.vault.create_order(
            &(200 * USDC),
            &php(6455),
            &100,
            &php(6350),
            &self.splits(),
            &(NOW + 24 * HOUR),
            &fallback,
            &hash(&self.env, 0xA7),
        )
    }

    fn jar_balance(&self, jar_id: u64) -> i128 {
        self.vault.jar(&jar_id).balance
    }

    fn deposit(&self, jar_id: u64, amount: i128) {
        let jar_address = MuxedAddress::new(self.vault_id.clone(), jar_id);
        self.vault
            .deposit_to_jar(MuxedAddress::from(self.owner.clone()), &jar_address, &amount);
    }

    fn past_deadline(&self) {
        self.env.ledger().set_timestamp(NOW + 24 * HOUR);
    }
}

fn contract_error<T, E: core::fmt::Debug>(
    result: Result<T, Result<E, InvokeError>>,
) -> InvokeError {
    match result {
        Err(Err(e)) => e,
        Err(Ok(e)) => panic!("decoded as vault error {e:?}"),
        Ok(_) => panic!("call succeeded"),
    }
}

// ----- Orders: target hit and auto-split ----------------------------------

#[test]
fn target_hit_settles_and_splits_into_jars() {
    let t = setup();
    let order_id = t.order(DeadlineFallback::Refund);
    assert_eq!(t.usdc.balance(&t.vault_id), 200 * USDC);

    t.guard.set_rate(&php(6455));
    assert_eq!(t.vault.trigger_order(&order_id), OrderStatus::Settled);

    let order = t.vault.order(&order_id);
    assert_eq!(order.status, OrderStatus::Settled);
    assert_eq!(order.settled_rate, php(6455));
    // ₱64.55 less 1% spread = ₱63.9045
    assert_eq!(order.effective_rate, 639_045_000);
    assert_eq!(order.attestation_hash, hash(&t.env, 0xA7));
    // The rate is locked: $200 x ₱63.9045 = ₱12,780.90, in pesos.
    assert_eq!(order.peso_amount, 127_809 * PESO / 10);
    assert_eq!(t.jar_balance(t.jars.groceries), 51_123_600_000); // 40%
    assert_eq!(t.jar_balance(t.jars.tuition), 38_342_700_000); // 30%
    assert_eq!(t.jar_balance(t.jars.utilities), 25_561_800_000); // 20%
    assert_eq!(t.jar_balance(t.jars.emergency), 12_780_900_000); // remainder
    assert_eq!(t.peso.balance(&t.vault_id), order.peso_amount);
    // The partner got the dollars; the vault keeps none.
    assert_eq!(t.usdc.balance(&t.vault_id), 0);
    assert_eq!(t.usdc.balance(&t.partner), 200 * USDC);
}

#[test]
fn claim_pays_the_locked_pesos_whatever_the_rate_does_later() {
    let t = setup();
    let id = t.order(DeadlineFallback::Refund);
    t.guard.set_rate(&php(6455));
    t.vault.trigger_order(&id);
    let groceries = t.jar_balance(t.jars.groceries);
    // The peso crashes afterwards: the jar still holds the same pesos.
    t.guard.set_rate(&php(5000));
    t.vault.claim_from_jar(&t.jars.groceries, &groceries);
    assert_eq!(t.peso.balance(&t.family), 51_123_600_000);
}

#[test]
fn partner_without_liquidity_keeps_order_pending_then_refunds() {
    let t = setup();
    let id = t.order(DeadlineFallback::Refund);
    t.peso.approve(&t.partner, &t.vault_id, &0, &(t.env.ledger().sequence() + 10));
    t.guard.set_rate(&php(6455));
    assert_eq!(
        t.vault.try_trigger_order(&id),
        Err(Ok(VaultError::PartnerLiquidityUnavailable))
    );
    assert_eq!(t.vault.order(&id).status, OrderStatus::Pending);
    assert_eq!(t.usdc.balance(&t.vault_id), 200 * USDC);

    t.past_deadline();
    let before = t.usdc.balance(&t.owner);
    assert_eq!(t.vault.trigger_order(&id), OrderStatus::Refunded);
    assert_eq!(t.usdc.balance(&t.owner), before + 200 * USDC);
    assert_eq!(t.jar_balance(t.jars.groceries), 0);
}

#[test]
fn split_never_loses_a_stroop() {
    let t = setup();
    let splits = vec![
        &t.env,
        Split { jar_id: t.jars.groceries, bps: 3_333 },
        Split { jar_id: t.jars.tuition, bps: 3_333 },
        Split { jar_id: t.jars.utilities, bps: 3_334 },
    ];
    let amount = 1_000_001;
    let id = t.vault.create_order(
        &amount,
        &php(6000),
        &0,
        &php(6000),
        &splits,
        &(NOW + HOUR),
        &DeadlineFallback::Refund,
        &hash(&t.env, 1),
    );
    t.guard.set_rate(&php(6000));
    t.vault.trigger_order(&id);
    let total = t.jar_balance(t.jars.groceries)
        + t.jar_balance(t.jars.tuition)
        + t.jar_balance(t.jars.utilities);
    // 1,000,001 USDC stroops x ₱60 = 60,000,060 peso stroops, all of it split.
    assert_eq!(total, 60_000_060);
    assert_eq!(total, t.vault.order(&id).peso_amount);
    assert_eq!(t.jar_balance(t.jars.groceries), 19_998_019);
    assert_eq!(t.jar_balance(t.jars.utilities), 20_004_022);
}

#[test]
fn target_not_reached_keeps_order_pending() {
    let t = setup();
    let id = t.order(DeadlineFallback::Refund);
    t.guard.set_rate(&php(6400));
    assert_eq!(
        t.vault.try_trigger_order(&id),
        Err(Ok(VaultError::TargetNotReached))
    );
    assert_eq!(t.vault.order(&id).status, OrderStatus::Pending);
}

#[test]
fn effective_rate_below_floor_is_rejected() {
    let t = setup();
    // Target ₱64.55 reached, but a 3% spread puts the effective rate at
    // ₱62.61, under the ₱63.50 floor.
    let id = t.vault.create_order(
        &(100 * USDC),
        &php(6455),
        &300,
        &php(6350),
        &t.splits(),
        &(NOW + HOUR),
        &DeadlineFallback::Refund,
        &hash(&t.env, 2),
    );
    t.guard.set_rate(&php(6455));
    assert_eq!(
        t.vault.try_trigger_order(&id),
        Err(Ok(VaultError::EffectiveRateBelowFloor))
    );
}

// ----- Orders: oracle failures surface the guard's error -------------------

#[test]
fn glitch_spike_blocked_with_guard_error_109() {
    let t = setup();
    let id = t.order(DeadlineFallback::SendAtCurrent);
    t.guard.set_error(&GuardError::OracleJumpTooHigh);
    assert_eq!(
        contract_error(t.vault.try_trigger_order(&id)),
        InvokeError::Contract(GuardError::OracleJumpTooHigh as u32)
    );
    assert_eq!(t.vault.order(&id).status, OrderStatus::Pending);
    assert_eq!(t.usdc.balance(&t.vault_id), 200 * USDC);
}

#[test]
fn stale_feed_blocked_with_guard_error_106() {
    let t = setup();
    let id = t.order(DeadlineFallback::Refund);
    t.guard.set_error(&GuardError::StalePrice);
    assert_eq!(
        contract_error(t.vault.try_trigger_order(&id)),
        InvokeError::Contract(GuardError::StalePrice as u32)
    );
}

// ----- Orders: deadline fallbacks -------------------------------------------

#[test]
fn deadline_send_at_current_settles_when_floor_holds() {
    let t = setup();
    let id = t.order(DeadlineFallback::SendAtCurrent);
    t.guard.set_rate(&php(6440)); // below target, effective ₱63.756 ≥ floor
    t.past_deadline();
    assert_eq!(t.vault.trigger_order(&id), OrderStatus::Settled);
    assert_eq!(t.vault.order(&id).settled_rate, php(6440));
}

#[test]
fn deadline_send_at_current_refunds_when_floor_fails() {
    let t = setup();
    let id = t.order(DeadlineFallback::SendAtCurrent);
    t.guard.set_rate(&php(6000));
    t.past_deadline();
    let before = t.usdc.balance(&t.owner);
    assert_eq!(t.vault.trigger_order(&id), OrderStatus::Refunded);
    assert_eq!(t.usdc.balance(&t.owner), before + 200 * USDC);
}

#[test]
fn deadline_send_at_current_refunds_when_oracle_is_down() {
    let t = setup();
    let id = t.order(DeadlineFallback::SendAtCurrent);
    t.guard.set_error(&GuardError::StalePrice);
    t.past_deadline();
    assert_eq!(t.vault.trigger_order(&id), OrderStatus::Refunded);
    assert_eq!(t.usdc.balance(&t.vault_id), 0);
}

#[test]
fn deadline_refund_returns_everything() {
    let t = setup();
    let id = t.order(DeadlineFallback::Refund);
    t.guard.set_rate(&php(6440));
    t.past_deadline();
    let before = t.usdc.balance(&t.owner);
    assert_eq!(t.vault.trigger_order(&id), OrderStatus::Refunded);
    assert_eq!(t.usdc.balance(&t.owner), before + 200 * USDC);
    assert_eq!(t.jar_balance(t.jars.groceries), 0);
}

// ----- Orders: cancel and validation ----------------------------------------

#[test]
fn cancel_refunds_in_full_and_only_once() {
    let t = setup();
    let before = t.usdc.balance(&t.owner);
    let id = t.order(DeadlineFallback::Refund);
    t.vault.cancel_order(&id);
    assert_eq!(t.usdc.balance(&t.owner), before);
    assert_eq!(t.vault.order(&id).status, OrderStatus::Cancelled);
    assert_eq!(t.vault.try_cancel_order(&id), Err(Ok(VaultError::OrderNotPending)));
    assert_eq!(t.vault.try_trigger_order(&id), Err(Ok(VaultError::OrderNotPending)));
}

#[test]
fn settled_order_cannot_be_triggered_again() {
    let t = setup();
    let id = t.order(DeadlineFallback::Refund);
    t.guard.set_rate(&php(6500));
    t.vault.trigger_order(&id);
    assert_eq!(t.vault.try_trigger_order(&id), Err(Ok(VaultError::OrderNotPending)));
}

#[test]
fn invalid_splits_are_rejected() {
    let t = setup();
    let create = |splits: Vec<Split>| {
        t.vault.try_create_order(
            &(10 * USDC),
            &php(6000),
            &0,
            &php(5900),
            &splits,
            &(NOW + HOUR),
            &DeadlineFallback::Refund,
            &hash(&t.env, 3),
        )
    };
    let short = vec![&t.env, Split { jar_id: t.jars.groceries, bps: 9_999 }];
    assert_eq!(create(short), Err(Ok(VaultError::InvalidSplits)));
    let duplicate = vec![
        &t.env,
        Split { jar_id: t.jars.groceries, bps: 5_000 },
        Split { jar_id: t.jars.groceries, bps: 5_000 },
    ];
    assert_eq!(create(duplicate), Err(Ok(VaultError::InvalidSplits)));
    let unknown = vec![&t.env, Split { jar_id: 99, bps: 10_000 }];
    assert_eq!(create(unknown), Err(Ok(VaultError::JarNotFound)));
    assert_eq!(create(Vec::new(&t.env)), Err(Ok(VaultError::InvalidSplits)));
}

#[test]
fn invalid_order_parameters_are_rejected() {
    let t = setup();
    let splits = t.splits();
    let try_create = |amount: i128, spread: u32, deadline: u64| {
        t.vault.try_create_order(
            &amount,
            &php(6000),
            &spread,
            &php(5900),
            &splits,
            &deadline,
            &DeadlineFallback::Refund,
            &hash(&t.env, 4),
        )
    };
    assert_eq!(try_create(0, 0, NOW + HOUR), Err(Ok(VaultError::InvalidAmount)));
    assert_eq!(try_create(USDC, 1_001, NOW + HOUR), Err(Ok(VaultError::InvalidSpread)));
    assert_eq!(try_create(USDC, 0, NOW), Err(Ok(VaultError::InvalidDeadline)));
    assert_eq!(
        try_create(USDC, 0, NOW + 91 * 24 * HOUR),
        Err(Ok(VaultError::InvalidDeadline))
    );
}

#[test]
#[should_panic]
fn create_order_requires_owner_auth() {
    let t = setup();
    t.env.set_auths(&[]);
    t.order(DeadlineFallback::Refund);
}

// ----- CAP-84 deposits and claims ----------------------------------------------

#[test]
fn deposit_routes_by_muxed_jar_id() {
    let t = setup();
    t.deposit(t.jars.utilities, 25 * USDC);
    assert_eq!(t.jar_balance(t.jars.utilities), 25 * USDC);
    assert_eq!(t.jar_balance(t.jars.groceries), 0);
    assert_eq!(t.peso.balance(&t.vault_id), 25 * USDC);
}

#[test]
fn deposit_from_a_muxed_sender_charges_its_base_address() {
    let t = setup();
    let from = MuxedAddress::new(t.owner.clone(), 777);
    let jar = MuxedAddress::new(t.vault_id.clone(), t.jars.groceries);
    let before = t.peso.balance(&t.owner);
    t.vault.deposit_to_jar(&from, &jar, &(5 * USDC));
    assert_eq!(t.peso.balance(&t.owner), before - 5 * USDC);
    assert_eq!(t.jar_balance(t.jars.groceries), 5 * USDC);
}

#[test]
fn deposit_rejects_foreign_or_unmuxed_addresses() {
    let t = setup();
    let from = MuxedAddress::from(t.owner.clone());
    let foreign = MuxedAddress::new(Address::generate(&t.env), t.jars.groceries);
    assert_eq!(
        t.vault.try_deposit_to_jar(&from, &foreign, &USDC),
        Err(Ok(VaultError::InvalidJarAddress))
    );
    let unmuxed = MuxedAddress::from(t.vault_id.clone());
    assert_eq!(
        t.vault.try_deposit_to_jar(&from, &unmuxed, &USDC),
        Err(Ok(VaultError::MissingJarId))
    );
    let missing = MuxedAddress::new(t.vault_id.clone(), 42);
    assert_eq!(
        t.vault.try_deposit_to_jar(&from, &missing, &USDC),
        Err(Ok(VaultError::JarNotFound))
    );
}

#[test]
fn recipient_claims_from_jar() {
    let t = setup();
    t.deposit(t.jars.groceries, 30 * USDC);
    t.vault.claim_from_jar(&t.jars.groceries, &(10 * USDC));
    assert_eq!(t.peso.balance(&t.family), 10 * USDC);
    assert_eq!(t.jar_balance(t.jars.groceries), 20 * USDC);
    assert_eq!(
        t.vault.try_claim_from_jar(&t.jars.groceries, &(21 * USDC)),
        Err(Ok(VaultError::InsufficientJarBalance))
    );
}

#[test]
fn set_jar_recipient_redirects_claims() {
    let t = setup();
    let new_recipient = Address::generate(&t.env);
    t.deposit(t.jars.tuition, 10 * USDC);
    t.vault.set_jar_recipient(&t.jars.tuition, &new_recipient);
    t.vault.claim_from_jar(&t.jars.tuition, &(10 * USDC));
    assert_eq!(t.peso.balance(&new_recipient), 10 * USDC);
}

// ----- Emergency freeze -----------------------------------------------------------

#[test]
fn freeze_blocks_money_movement_but_not_cancel() {
    let t = setup();
    let id = t.order(DeadlineFallback::Refund);
    t.deposit(t.jars.groceries, 10 * USDC);
    t.vault.emergency_freeze(&true);

    t.guard.set_rate(&php(6500));
    assert_eq!(t.vault.try_trigger_order(&id), Err(Ok(VaultError::Frozen)));
    assert_eq!(
        t.vault.try_claim_from_jar(&t.jars.groceries, &USDC),
        Err(Ok(VaultError::Frozen))
    );
    t.vault.cancel_order(&id);

    t.vault.emergency_freeze(&false);
    t.vault.claim_from_jar(&t.jars.groceries, &USDC);
}

// ----- Receipts -----------------------------------------------------------------

#[test]
fn receipt_is_recorded_once() {
    let t = setup();
    let h = hash(&t.env, 0x10);
    t.vault.record_receipt(
        &t.family,
        &t.jars.groceries,
        &h,
        &(12 * USDC),
        &ReceiptCategory::Groceries,
        &UploaderRole::Family,
        &None,
    );
    let receipt = t.vault.receipt(&h);
    assert_eq!(receipt.jar_id, t.jars.groceries);
    assert_eq!(receipt.superseded_by, None);
    assert_eq!(
        t.vault.try_record_receipt(
            &t.family,
            &t.jars.groceries,
            &h,
            &(12 * USDC),
            &ReceiptCategory::Groceries,
            &UploaderRole::Family,
            &None,
        ),
        Err(Ok(VaultError::DuplicateReceipt))
    );
}

#[test]
fn revised_receipt_links_both_ways_and_only_once() {
    let t = setup();
    let original = hash(&t.env, 0x20);
    let revision = hash(&t.env, 0x21);
    let record = |h: &BytesN<32>, replaces: Option<BytesN<32>>| {
        t.vault.try_record_receipt(
            &t.recorder,
            &t.jars.utilities,
            h,
            &(30 * USDC),
            &ReceiptCategory::Utilities,
            &UploaderRole::Merchant,
            &replaces,
        )
    };
    record(&original, None).unwrap().unwrap();
    record(&revision, Some(original.clone())).unwrap().unwrap();
    assert_eq!(t.vault.receipt(&original).superseded_by, Some(revision.clone()));
    assert_eq!(t.vault.receipt(&revision).replaces_hash, Some(original.clone()));

    let second_revision = hash(&t.env, 0x22);
    assert_eq!(
        record(&second_revision, Some(original.clone())),
        Err(Ok(VaultError::ReceiptAlreadyRevised))
    );
    assert_eq!(
        record(&second_revision, Some(hash(&t.env, 0x99))),
        Err(Ok(VaultError::ReceiptNotFound))
    );
}

#[test]
fn revision_must_stay_in_the_same_jar() {
    let t = setup();
    let original = hash(&t.env, 0x30);
    t.vault.record_receipt(
        &t.family,
        &t.jars.groceries,
        &original,
        &USDC,
        &ReceiptCategory::Groceries,
        &UploaderRole::Family,
        &None,
    );
    assert_eq!(
        t.vault.try_record_receipt(
            &t.family,
            &t.jars.utilities,
            &hash(&t.env, 0x31),
            &USDC,
            &ReceiptCategory::Utilities,
            &UploaderRole::Family,
            &Some(original),
        ),
        Err(Ok(VaultError::ReceiptJarMismatch))
    );
}

#[test]
fn merchant_receipts_only_from_the_recorder() {
    let t = setup();
    let stranger = Address::generate(&t.env);
    for (uploader, role) in [
        (stranger.clone(), UploaderRole::Merchant),
        (t.family.clone(), UploaderRole::Merchant),
        (stranger, UploaderRole::Family),
    ] {
        assert_eq!(
            t.vault.try_record_receipt(
                &uploader,
                &t.jars.groceries,
                &hash(&t.env, 0x40),
                &USDC,
                &ReceiptCategory::Groceries,
                &role,
                &None,
            ),
            Err(Ok(VaultError::Unauthorized))
        );
    }
}

// ----- Overrides ----------------------------------------------------------------

impl T<'_> {
    fn request(&self, source: u64, target: u64, amount: i128) -> u64 {
        self.vault.request_override(
            &self.family,
            &source,
            &target,
            &amount,
            &hash(&self.env, 0x50),
            &None,
        )
    }

    fn cosigners(&self) -> Vec<Address> {
        vec![&self.env, self.cosigner_a.clone(), self.cosigner_b.clone()]
    }
}

#[test]
fn emergency_override_by_two_cosigners_moves_funds_once() {
    let t = setup();
    // Fund jars through a settled order so recurring splits exist.
    let order_id = t.order(DeadlineFallback::Refund);
    t.guard.set_rate(&php(6500));
    t.vault.trigger_order(&order_id);
    let splits_before = t.vault.order(&order_id).splits;
    // The order gave Emergency $20; top it up so it can cover the request.
    t.deposit(t.jars.emergency, 20 * USDC);
    let emergency_before = t.jar_balance(t.jars.emergency);
    let utilities_before = t.jar_balance(t.jars.utilities);

    // ₱1,500 ≈ $25.64 Emergency -> Utilities, backed by a recorded bill.
    let bill = hash(&t.env, 0x60);
    t.vault.record_receipt(
        &t.family,
        &t.jars.emergency,
        &bill,
        &(25 * USDC),
        &ReceiptCategory::Medical,
        &UploaderRole::Family,
        &None,
    );
    let amount = 256_400_000; // $25.64
    let id = t.vault.request_override(
        &t.family,
        &t.jars.emergency,
        &t.jars.utilities,
        &amount,
        &hash(&t.env, 0x61),
        &Some(bill),
    );
    let request = t.vault.override_request(&id);
    assert_eq!(request.status, OverrideStatus::Pending);
    assert_eq!(request.expires_ts, NOW + 48 * HOUR);

    t.vault.approve_override(&id, &t.cosigners());
    assert_eq!(t.jar_balance(t.jars.emergency), emergency_before - amount);
    assert_eq!(t.jar_balance(t.jars.utilities), utilities_before + amount);
    assert_eq!(t.vault.override_request(&id).status, OverrideStatus::Approved);
    assert_eq!(t.vault.jar(&t.jars.emergency).fast_lane_used, amount);

    // Executes once; recurring splits and the cap are untouched.
    assert_eq!(
        t.vault.try_approve_override(&id, &t.cosigners()),
        Err(Ok(VaultError::OverrideNotPending))
    );
    assert_eq!(t.vault.order(&order_id).splits, splits_before);
    assert_eq!(t.vault.jar(&t.jars.emergency).fast_lane_cap, 34 * USDC);
}

#[test]
fn emergency_fast_lane_cap_is_enforced_and_resets_monthly() {
    let t = setup();
    t.deposit(t.jars.emergency, 100 * USDC);
    let first = t.request(t.jars.emergency, t.jars.groceries, 30 * USDC);
    t.vault.approve_override(&first, &t.cosigners());

    let second = t.request(t.jars.emergency, t.jars.groceries, 5 * USDC);
    assert_eq!(
        t.vault.try_approve_override(&second, &t.cosigners()),
        Err(Ok(VaultError::FastLaneCapExceeded))
    );
    // The owner is not bound by the co-signer fast-lane cap.
    t.vault.approve_override(&second, &vec![&t.env, t.owner.clone()]);

    t.env.ledger().set_timestamp(NOW + 30 * 24 * HOUR);
    let third = t.request(t.jars.emergency, t.jars.groceries, 30 * USDC);
    t.vault.approve_override(&third, &t.cosigners());
}

#[test]
fn locked_jar_override_needs_the_owner() {
    let t = setup();
    t.deposit(t.jars.tuition, 50 * USDC);
    let id = t.request(t.jars.tuition, t.jars.groceries, 10 * USDC);
    assert_eq!(
        t.vault.try_approve_override(&id, &t.cosigners()),
        Err(Ok(VaultError::OwnerApprovalRequired))
    );
    t.vault.approve_override(&id, &vec![&t.env, t.owner.clone()]);
    assert_eq!(t.jar_balance(t.jars.tuition), 40 * USDC);
}

#[test]
fn everyday_jar_override_needs_the_owner() {
    let t = setup();
    t.deposit(t.jars.groceries, 50 * USDC);
    let id = t.request(t.jars.groceries, t.jars.utilities, 10 * USDC);
    assert_eq!(
        t.vault.try_approve_override(&id, &t.cosigners()),
        Err(Ok(VaultError::OwnerApprovalRequired))
    );
}

#[test]
fn approvers_must_be_two_distinct_cosigners_or_the_owner() {
    let t = setup();
    t.deposit(t.jars.emergency, 50 * USDC);
    let id = t.request(t.jars.emergency, t.jars.groceries, USDC);
    let same_twice = vec![&t.env, t.cosigner_a.clone(), t.cosigner_a.clone()];
    let with_stranger = vec![&t.env, t.cosigner_a.clone(), Address::generate(&t.env)];
    let only_one = vec![&t.env, t.cosigner_a.clone()];
    for approvers in [same_twice, with_stranger, only_one] {
        assert_eq!(
            t.vault.try_approve_override(&id, &approvers),
            Err(Ok(VaultError::InvalidApprovers))
        );
    }
}

#[test]
fn override_expires_after_48_hours() {
    let t = setup();
    t.deposit(t.jars.emergency, 50 * USDC);
    let id = t.request(t.jars.emergency, t.jars.groceries, USDC);

    assert_eq!(
        t.vault.try_decline_or_expire_override(&id, &None),
        Err(Ok(VaultError::OverrideNotExpired))
    );
    t.env.ledger().set_timestamp(NOW + 48 * HOUR + 1);
    assert_eq!(
        t.vault.try_approve_override(&id, &t.cosigners()),
        Err(Ok(VaultError::OverrideExpired))
    );
    // Anyone (the keeper) may close it once expired.
    assert_eq!(
        t.vault.decline_or_expire_override(&id, &None),
        OverrideStatus::Expired
    );
    assert_eq!(t.jar_balance(t.jars.emergency), 50 * USDC);
}

#[test]
fn owner_can_decline_before_expiry() {
    let t = setup();
    t.deposit(t.jars.groceries, 50 * USDC);
    let id = t.request(t.jars.groceries, t.jars.utilities, USDC);
    let stranger = Address::generate(&t.env);
    assert_eq!(
        t.vault.try_decline_or_expire_override(&id, &Some(stranger)),
        Err(Ok(VaultError::Unauthorized))
    );
    assert_eq!(
        t.vault.decline_or_expire_override(&id, &Some(t.owner.clone())),
        OverrideStatus::Declined
    );
}

#[test]
fn override_request_validation() {
    let t = setup();
    let stranger = Address::generate(&t.env);
    let note = hash(&t.env, 0x70);
    assert_eq!(
        t.vault.try_request_override(
            &stranger,
            &t.jars.groceries,
            &t.jars.utilities,
            &USDC,
            &note,
            &None
        ),
        Err(Ok(VaultError::Unauthorized))
    );
    assert_eq!(
        t.vault.try_request_override(
            &t.family,
            &t.jars.groceries,
            &t.jars.groceries,
            &USDC,
            &note,
            &None
        ),
        Err(Ok(VaultError::SameJar))
    );
    assert_eq!(
        t.vault.try_request_override(
            &t.family,
            &t.jars.groceries,
            &t.jars.utilities,
            &USDC,
            &note,
            &Some(hash(&t.env, 0x71))
        ),
        Err(Ok(VaultError::ReceiptNotFound))
    );
}

#[test]
fn override_larger_than_jar_balance_fails() {
    let t = setup();
    t.deposit(t.jars.groceries, 5 * USDC);
    let id = t.request(t.jars.groceries, t.jars.utilities, 6 * USDC);
    assert_eq!(
        t.vault.try_approve_override(&id, &vec![&t.env, t.owner.clone()]),
        Err(Ok(VaultError::InsufficientJarBalance))
    );
}

// ----- Admin --------------------------------------------------------------------

#[test]
fn cosigner_rules() {
    let t = setup();
    let a = Address::generate(&t.env);
    assert_eq!(
        t.vault.try_set_emergency_cosigners(&vec![&t.env, a.clone(), a.clone()]),
        Err(Ok(VaultError::InvalidCosigners))
    );
    assert_eq!(
        t.vault.try_set_emergency_cosigners(&vec![&t.env, a.clone(), t.owner.clone()]),
        Err(Ok(VaultError::InvalidCosigners))
    );
    assert_eq!(
        t.vault.try_set_emergency_cosigners(&vec![&t.env, a]),
        Err(Ok(VaultError::InvalidCosigners))
    );
}

#[test]
fn jar_limits() {
    let t = setup();
    assert_eq!(
        t.vault
            .try_create_jar(&JarKind::Groceries, &TrustTier::Everyday, &t.family, &USDC),
        Err(Ok(VaultError::InvalidConfig))
    );
    for _ in 0..4 {
        t.vault
            .create_jar(&JarKind::Other, &TrustTier::Everyday, &t.family, &0);
    }
    assert_eq!(
        t.vault
            .try_create_jar(&JarKind::Other, &TrustTier::Everyday, &t.family, &0),
        Err(Ok(VaultError::TooManyJars))
    );
    assert_eq!(t.vault.jars().len(), 8);
}

// ----- CAP-87 post-quantum lock -------------------------------------------

/// Addresses that authorized the most recent top-level call.
fn signers(t: &T) -> std::vec::Vec<Address> {
    t.env.auths().into_iter().map(|(address, _)| address).collect()
}

#[test]
fn pq_lock_guards_payout_changes_and_unfreezing() {
    let t = setup();
    let guardian = Address::generate(&t.env);

    // Turning the lock on needs the owner and the new guardian.
    t.vault.set_pq_guardian(&Some(guardian.clone()));
    assert_eq!(signers(&t), std::vec![t.owner.clone(), guardian.clone()]);
    assert_eq!(t.vault.pq_guardian(), Some(guardian.clone()));

    t.vault.set_jar_recipient(&t.jars.tuition, &Address::generate(&t.env));
    assert_eq!(signers(&t), std::vec![t.owner.clone(), guardian.clone()]);

    // Freezing stays a single signature; lifting the freeze needs the guardian.
    t.vault.emergency_freeze(&true);
    assert_eq!(signers(&t), std::vec![t.owner.clone()]);
    t.vault.emergency_freeze(&false);
    assert_eq!(signers(&t), std::vec![t.owner.clone(), guardian.clone()]);
}

#[test]
fn pq_lock_off_or_swapped_only_with_the_current_guardian() {
    let t = setup();
    let first = Address::generate(&t.env);
    let second = Address::generate(&t.env);
    t.vault.set_pq_guardian(&Some(first.clone()));

    t.vault.set_pq_guardian(&Some(second.clone()));
    assert_eq!(signers(&t), std::vec![t.owner.clone(), first.clone(), second.clone()]);

    t.vault.set_pq_guardian(&None);
    assert_eq!(signers(&t), std::vec![t.owner.clone(), second.clone()]);
    assert_eq!(t.vault.pq_guardian(), None);

    // Lock off: back to the owner alone.
    t.vault.set_jar_recipient(&t.jars.tuition, &Address::generate(&t.env));
    assert_eq!(signers(&t), std::vec![t.owner.clone()]);
}

#[test]
fn pq_lock_rejects_the_owner_signing_alone() {
    use soroban_sdk::{testutils::{MockAuth, MockAuthInvoke}, IntoVal};

    let t = setup();
    let guardian = Address::generate(&t.env);
    t.vault.set_pq_guardian(&Some(guardian));

    let recipient = Address::generate(&t.env);
    let args = (t.jars.tuition, recipient.clone()).into_val(&t.env);
    t.env.mock_auths(&[MockAuth {
        address: &t.owner,
        invoke: &MockAuthInvoke {
            contract: &t.vault_id,
            fn_name: "set_jar_recipient",
            args,
            sub_invokes: &[],
        },
    }]);
    assert!(t.vault.try_set_jar_recipient(&t.jars.tuition, &recipient).is_err());
}
