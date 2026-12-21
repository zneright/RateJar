extern crate std;

use super::*;
use ml_dsa::{ExpandedSigningKey, MlDsa65};
use soroban_sdk::{
    auth::ContractContext, testutils::Address as _, vec, Address, BytesN, Env, Error, IntoVal, Symbol, Val,
};

// Keys come from a fixed seed so the tests are deterministic.
fn keypair(seed: u8) -> ExpandedSigningKey<MlDsa65> {
    ExpandedSigningKey::from_seed(&[seed; 32].into())
}

fn sign(env: &Env, signer: &ExpandedSigningKey<MlDsa65>, payload: &BytesN<32>, context: &[u8]) -> Val {
    let signature = signer.sign_deterministic(payload.to_array().as_slice(), context).unwrap();
    BytesN::<SIGNATURE_LEN>::from_array(env, &signature.encode().into()).into_val(env)
}

fn guardian(env: &Env, vault: &Address, signer: &ExpandedSigningKey<MlDsa65>) -> Address {
    let public_key = BytesN::<PUBLIC_KEY_LEN>::from_array(env, &signer.verifying_key().encode().into());
    env.register(PqGuardian, PqGuardianArgs::__constructor(vault, &public_key))
}

fn payload_bytes(env: &Env, fill: u8) -> BytesN<32> {
    BytesN::from_array(env, &[fill; 32])
}

fn call(env: &Env, contract: &Address, fn_name: &str) -> Context {
    Context::Contract(ContractContext {
        contract: contract.clone(),
        fn_name: Symbol::new(env, fn_name),
        args: vec![env],
    })
}

/// What the host returns when an ML-DSA signature does not verify.
fn invalid_signature() -> Error {
    Error::from_type_and_code(soroban_sdk::xdr::ScErrorType::Crypto, soroban_sdk::xdr::ScErrorCode::InvalidInput)
}

#[test]
fn accepts_a_valid_signature_for_each_lock_protected_call() {
    let env = Env::default();
    let vault = Address::generate(&env);
    let signer = keypair(1);
    let account = guardian(&env, &vault, &signer);

    for name in LOCK_PROTECTED {
        let payload = payload_bytes(&env, 1);
        let result = env.try_invoke_contract_check_auth::<Error>(
            &account,
            &payload,
            sign(&env, &signer, &payload, CONTEXT),
            &vec![&env, call(&env, &vault, name)],
        );
        assert_eq!(result, Ok(()), "{name}");
    }
}

#[test]
fn rejects_a_signature_from_another_key() {
    let env = Env::default();
    let vault = Address::generate(&env);
    let account = guardian(&env, &vault, &keypair(1));

    let payload = payload_bytes(&env, 2);
    assert_eq!(
        env.try_invoke_contract_check_auth::<Error>(
            &account,
            &payload,
            sign(&env, &keypair(2), &payload, CONTEXT),
            &vec![&env, call(&env, &vault, "set_jar_recipient")],
        ),
        Err(Ok(invalid_signature()))
    );
}

#[test]
fn rejects_a_signature_over_another_payload() {
    let env = Env::default();
    let vault = Address::generate(&env);
    let signer = keypair(1);
    let account = guardian(&env, &vault, &signer);

    let signed = payload_bytes(&env, 3);
    let other = payload_bytes(&env, 4);
    assert_eq!(
        env.try_invoke_contract_check_auth::<Error>(
            &account,
            &other,
            sign(&env, &signer, &signed, CONTEXT),
            &vec![&env, call(&env, &vault, "set_jar_recipient")],
        ),
        Err(Ok(invalid_signature()))
    );
}

#[test]
fn rejects_a_signature_made_with_another_context() {
    let env = Env::default();
    let vault = Address::generate(&env);
    let signer = keypair(1);
    let account = guardian(&env, &vault, &signer);

    let payload = payload_bytes(&env, 5);
    assert_eq!(
        env.try_invoke_contract_check_auth::<Error>(
            &account,
            &payload,
            sign(&env, &signer, &payload, b""),
            &vec![&env, call(&env, &vault, "emergency_freeze")],
        ),
        Err(Ok(invalid_signature()))
    );
}

#[test]
fn refuses_calls_outside_the_lock() {
    let env = Env::default();
    let vault = Address::generate(&env);
    let signer = keypair(1);
    let account = guardian(&env, &vault, &signer);

    // A valid signature still can't authorize moving money out of a jar...
    let payload = payload_bytes(&env, 6);
    assert_eq!(
        env.try_invoke_contract_check_auth::<Error>(
            &account,
            &payload,
            sign(&env, &signer, &payload, CONTEXT),
            &vec![&env, call(&env, &vault, "claim_from_jar")],
        ),
        Err(Ok(Error::from_contract_error(GuardianError::NotLockProtected as u32)))
    );

    // ...or a lock-protected function on some other vault.
    let elsewhere = Address::generate(&env);
    let payload = payload_bytes(&env, 7);
    assert_eq!(
        env.try_invoke_contract_check_auth::<Error>(
            &account,
            &payload,
            sign(&env, &signer, &payload, CONTEXT),
            &vec![&env, call(&env, &elsewhere, "set_jar_recipient")],
        ),
        Err(Ok(Error::from_contract_error(GuardianError::NotLockProtected as u32)))
    );
}

#[test]
fn exposes_its_vault_and_key_hash() {
    let env = Env::default();
    let vault = Address::generate(&env);
    let signer = keypair(1);
    let account = guardian(&env, &vault, &signer);
    let client = PqGuardianClient::new(&env, &account);

    let encoded: [u8; PUBLIC_KEY_LEN] = signer.verifying_key().encode().into();
    let expected = env.crypto().sha256(&Bytes::from_array(&env, &encoded)).to_bytes();
    assert_eq!(client.vault(), vault);
    assert_eq!(client.key_hash(), expected);
}
