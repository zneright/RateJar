extern crate std;

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use sep40::PriceData;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger},
    Address, BytesN, Env,
};

// ----- A minimal SEP-40 oracle standing in for Reflector --------------------

#[contract]
pub struct MockSep40;

#[contractimpl]
impl MockSep40 {
    pub fn set_price(env: Env, asset: Asset, price: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&asset, &PriceData { price, timestamp });
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        env.storage().instance().get(&asset)
    }

    pub fn decimals(_env: Env) -> u32 {
        14
    }
}

// ----- Fixture --------------------------------------------------------------

const NOW: u64 = 1_800_000_000;

fn php(value_centavos: i128) -> i128 {
    // ₱58.50 -> php(5850)
    value_centavos * RATE_SCALE / 100
}

fn default_config() -> GuardConfig {
    GuardConfig {
        max_staleness_secs: 900,
        max_deviation_bps: 150, // 1.5%
        max_jump_bps: 500,      // 5%
        min_sources: 2,
        min_rate: php(3000),
        max_rate: php(12000),
    }
}

struct Relay {
    key: SigningKey,
}

impl Relay {
    fn new(seed: u8) -> Self {
        Relay {
            key: SigningKey::from_bytes(&[seed; 32]),
        }
    }

    fn pubkey(&self, env: &Env) -> BytesN<32> {
        BytesN::from_array(env, &self.key.verifying_key().to_bytes())
    }

    fn sign(&self, env: &Env, client: &OracleGuardClient, rate: i128, ts: u64) -> BytesN<64> {
        let payload = client.relay_payload(&rate, &ts);
        let mut buf = std::vec![0u8; payload.len() as usize];
        payload.copy_into_slice(&mut buf);
        BytesN::from_array(env, &self.key.sign(&buf).to_bytes())
    }

    fn push(&self, env: &Env, client: &OracleGuardClient, rate: i128, ts: u64) {
        let sig = self.sign(env, client, rate, ts);
        client.submit_relay_price(&self.pubkey(env), &rate, &ts, &sig);
    }
}

struct Setup<'a> {
    env: Env,
    client: OracleGuardClient<'a>,
    relay_a: Relay,
    relay_b: Relay,
}

fn setup() -> Setup<'static> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let admin = Address::generate(&env);
    let id = env.register(OracleGuard, (admin, default_config()));
    let client = OracleGuardClient::new(&env, &id);
    let relay_a = Relay::new(1);
    let relay_b = Relay::new(2);
    client.add_source(&Source::SignedRelay(relay_a.pubkey(&env)));
    client.add_source(&Source::SignedRelay(relay_b.pubkey(&env)));
    Setup {
        env,
        client,
        relay_a,
        relay_b,
    }
}

// ----- Happy paths ----------------------------------------------------------

#[test]
fn median_of_two_fresh_relays() {
    let s = setup();
    s.relay_a.push(&s.env, &s.client, php(5850), NOW - 10);
    s.relay_b.push(&s.env, &s.client, php(5860), NOW - 20);

    let quote = s.client.get_validated_rate();
    assert_eq!(quote.rate, php(5855));
    assert_eq!(quote.sources_used, 2);
    assert_eq!(quote.timestamp, NOW - 20);
    assert_eq!(s.client.last_accepted(), Some(quote));
}

#[test]
fn reflector_style_feed_is_inverted() {
    let s = setup();
    let oracle_id = s.env.register(MockSep40, ());
    let oracle = MockSep40Client::new(&s.env, &oracle_id);
    // Reflector quotes USD per PHP with 14 decimals: 1 / 58.55 ≈ 0.017079419...
    let usd_per_php = 1_707_941_929_974_i128; // 0.01707941929974 * 10^14
    oracle.set_price(
        &Asset::Other(symbol_short!("PHP")),
        &usd_per_php,
        &(NOW - 60),
    );
    s.client.add_source(&Source::Sep40(Sep40Source {
        oracle: oracle_id,
        asset: symbol_short!("PHP"),
        decimals: 14,
        invert: true,
    }));
    s.relay_a.push(&s.env, &s.client, php(5850), NOW);
    s.relay_b.push(&s.env, &s.client, php(5860), NOW);

    let quote = s.client.get_validated_rate();
    assert_eq!(quote.sources_used, 3);
    // Median is the inverted Reflector price, ≈ ₱58.5500000.
    assert!((quote.rate - php(5855)).abs() < 10, "rate = {}", quote.rate);
}

#[test]
fn reflector_missing_php_counts_as_absent_source() {
    // Reflector Testnet returns None for PHP today; the guard must not count it.
    let s = setup();
    let oracle_id = s.env.register(MockSep40, ());
    s.client.add_source(&Source::Sep40(Sep40Source {
        oracle: oracle_id,
        asset: symbol_short!("PHP"),
        decimals: 14,
        invert: true,
    }));
    s.relay_a.push(&s.env, &s.client, php(5850), NOW);
    s.relay_b.push(&s.env, &s.client, php(5852), NOW);

    let quote = s.client.get_validated_rate();
    assert_eq!(quote.sources_used, 2);
}

#[test]
fn peek_does_not_move_the_anchor() {
    let s = setup();
    s.relay_a.push(&s.env, &s.client, php(5850), NOW);
    s.relay_b.push(&s.env, &s.client, php(5850), NOW);
    s.client.peek_validated_rate();
    assert_eq!(s.client.last_accepted(), None);
}

// ----- Fail-closed paths ----------------------------------------------------

#[test]
fn only_one_fresh_source_is_insufficient() {
    let s = setup();
    s.relay_a.push(&s.env, &s.client, php(5850), NOW);
    assert_eq!(
        s.client.try_get_validated_rate(),
        Err(Ok(GuardError::InsufficientSources))
    );
}

#[test]
fn stale_feed_fails_closed() {
    let s = setup();
    s.relay_a.push(&s.env, &s.client, php(5850), NOW);
    s.relay_b.push(&s.env, &s.client, php(5850), NOW - 901);
    assert_eq!(
        s.client.try_get_validated_rate(),
        Err(Ok(GuardError::StalePrice))
    );
}

#[test]
fn feed_goes_stale_as_time_passes() {
    let s = setup();
    s.relay_a.push(&s.env, &s.client, php(5850), NOW);
    s.relay_b.push(&s.env, &s.client, php(5850), NOW);
    s.client.get_validated_rate();
    s.env.ledger().set_timestamp(NOW + 901);
    assert_eq!(
        s.client.try_get_validated_rate(),
        Err(Ok(GuardError::StalePrice))
    );
}

#[test]
fn glitch_spike_to_95_is_blocked_by_max_jump() {
    let s = setup();
    s.relay_a.push(&s.env, &s.client, php(5850), NOW);
    s.relay_b.push(&s.env, &s.client, php(5850), NOW);
    s.client.get_validated_rate();

    // Both feeds report ₱95.00 — sources agree, so only the jump check can stop it.
    s.relay_a.push(&s.env, &s.client, php(9500), NOW + 1);
    s.relay_b.push(&s.env, &s.client, php(9500), NOW + 1);
    assert_eq!(
        s.client.try_get_validated_rate(),
        Err(Ok(GuardError::OracleJumpTooHigh))
    );
    // The anchor did not move.
    assert_eq!(s.client.last_accepted().unwrap().rate, php(5850));
}

#[test]
fn single_source_spike_is_blocked_by_deviation() {
    let s = setup();
    s.relay_a.push(&s.env, &s.client, php(5850), NOW);
    s.relay_b.push(&s.env, &s.client, php(9500), NOW);
    assert_eq!(
        s.client.try_get_validated_rate(),
        Err(Ok(GuardError::OracleDeviationTooHigh))
    );
}

#[test]
fn rate_outside_sanity_band_is_rejected() {
    let s = setup();
    s.relay_a.push(&s.env, &s.client, php(2500), NOW);
    s.relay_b.push(&s.env, &s.client, php(2500), NOW);
    assert_eq!(
        s.client.try_get_validated_rate(),
        Err(Ok(GuardError::RateOutOfBounds))
    );
}

#[test]
fn no_sources_configured() {
    let env = Env::default();
    env.mock_all_auths();
    let id = env.register(OracleGuard, (Address::generate(&env), default_config()));
    let client = OracleGuardClient::new(&env, &id);
    assert_eq!(
        client.try_get_validated_rate(),
        Err(Ok(GuardError::NoSources))
    );
}

// ----- Relay submission -----------------------------------------------------

#[test]
fn relay_replay_is_rejected() {
    let s = setup();
    s.relay_a.push(&s.env, &s.client, php(5850), NOW);
    let sig = s.relay_a.sign(&s.env, &s.client, php(5850), NOW);
    assert_eq!(
        s.client
            .try_submit_relay_price(&s.relay_a.pubkey(&s.env), &php(5850), &NOW, &sig),
        Err(Ok(GuardError::RelayReplay))
    );
}

#[test]
fn relay_timestamp_from_the_future_is_rejected() {
    let s = setup();
    let ts = NOW + 61;
    let sig = s.relay_a.sign(&s.env, &s.client, php(5850), ts);
    assert_eq!(
        s.client
            .try_submit_relay_price(&s.relay_a.pubkey(&s.env), &php(5850), &ts, &sig),
        Err(Ok(GuardError::RelayTimestampInFuture))
    );
}

#[test]
fn unregistered_relay_is_rejected() {
    let s = setup();
    let stranger = Relay::new(9);
    let sig = stranger.sign(&s.env, &s.client, php(5850), NOW);
    assert_eq!(
        s.client
            .try_submit_relay_price(&stranger.pubkey(&s.env), &php(5850), &NOW, &sig),
        Err(Ok(GuardError::UnknownRelay))
    );
}

#[test]
#[should_panic]
fn forged_signature_traps() {
    let s = setup();
    // Signed by relay B but submitted under relay A's key.
    let sig = s.relay_b.sign(&s.env, &s.client, php(5850), NOW);
    s.client
        .submit_relay_price(&s.relay_a.pubkey(&s.env), &php(5850), &NOW, &sig);
}

#[test]
#[should_panic]
fn signature_for_a_different_rate_traps() {
    let s = setup();
    let sig = s.relay_a.sign(&s.env, &s.client, php(5850), NOW);
    s.client
        .submit_relay_price(&s.relay_a.pubkey(&s.env), &php(9500), &NOW, &sig);
}

// ----- Admin ----------------------------------------------------------------

#[test]
#[should_panic]
fn add_source_requires_admin_auth() {
    let env = Env::default();
    let id = env.register(OracleGuard, (Address::generate(&env), default_config()));
    let client = OracleGuardClient::new(&env, &id);
    client.add_source(&Source::SignedRelay(BytesN::from_array(&env, &[7; 32])));
}

#[test]
fn duplicate_and_excess_sources_are_rejected() {
    let s = setup();
    assert_eq!(
        s.client
            .try_add_source(&Source::SignedRelay(s.relay_a.pubkey(&s.env))),
        Err(Ok(GuardError::DuplicateSource))
    );
    for seed in 3..6u8 {
        s.client
            .add_source(&Source::SignedRelay(Relay::new(seed).pubkey(&s.env)));
    }
    assert_eq!(
        s.client
            .try_add_source(&Source::SignedRelay(Relay::new(6).pubkey(&s.env))),
        Err(Ok(GuardError::TooManySources))
    );
}

#[test]
#[should_panic]
fn invalid_config_is_rejected_at_deploy() {
    let env = Env::default();
    let mut config = default_config();
    config.min_sources = 0;
    env.register(OracleGuard, (Address::generate(&env), config));
}

#[test]
fn inversion_math() {
    // 0.02 USD per PHP at 14 decimals -> exactly ₱50.0000000
    assert_eq!(invert_price(2_000_000_000_000, 14), Ok(php(5000)));
    assert_eq!(invert_price(0, 14), Err(GuardError::ArithmeticOverflow));
    assert_eq!(rescale(58_550_000_000, 9), Ok(php(5855)));
    assert_eq!(rescale(5855, 2), Ok(php(5855)));
}

/// Cross-language check: these bytes come from the server's TypeScript
/// `relayPayload` (server/src/oracleRelay.ts) for the same inputs. If either
/// side changes the format, this test fails.
#[test]
fn relay_payload_matches_typescript_relay() {
    let env = Env::default();
    let testnet_id: [u8; 32] = sha2_testnet_id();
    env.ledger().with_mut(|l| l.network_id = testnet_id);
    let guard_address = Address::from_str(
        &env,
        "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    );
    env.register_at(
        &guard_address,
        OracleGuard,
        (Address::generate(&env), default_config()),
    );
    let client = OracleGuardClient::new(&env, &guard_address);

    let payload = client.relay_payload(&641_520_200, &1_800_000_000);
    let mut bytes = std::vec![0u8; payload.len() as usize];
    payload.copy_into_slice(&mut bytes);
    let expected = "524154454a41522d46582d5631cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd47200000012000000015045cd5ec0729a768fd5ad02505852df4f028dce830e5ac52209ba48483b2f01000000000000000000000000263cd248000000006b49d200";
    let actual: std::string::String = bytes.iter().map(|b| std::format!("{b:02x}")).collect();
    assert_eq!(actual, expected);
}

/// SHA-256("Test SDF Network ; September 2015"), the Testnet network id.
fn sha2_testnet_id() -> [u8; 32] {
    let env = Env::default();
    env.crypto()
        .sha256(&soroban_sdk::Bytes::from_slice(
            &env,
            b"Test SDF Network ; September 2015",
        ))
        .to_array()
}
