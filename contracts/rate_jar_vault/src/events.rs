use crate::types::{Allocation, DeadlineFallback, ReceiptCategory, UploaderRole};
use soroban_sdk::{contractevent, Address, BytesN, Vec};

#[contractevent(topics = ["jar", "created"])]
pub struct JarCreated {
    #[topic]
    pub jar_id: u64,
    pub recipient: Address,
}

#[contractevent(topics = ["jar", "deposit"])]
pub struct Deposited {
    /// Routed from the CAP-84 `W...` jar address's mux id.
    #[topic]
    pub jar_id: u64,
    pub from: Address,
    /// Mux id of the sender, if it sent from a muxed address.
    pub from_mux_id: Option<u64>,
    pub amount: i128,
}

#[contractevent(topics = ["jar", "claim"])]
pub struct Claimed {
    #[topic]
    pub jar_id: u64,
    pub recipient: Address,
    pub amount: i128,
}

#[contractevent(topics = ["jar", "recipient"])]
pub struct JarRecipientSet {
    #[topic]
    pub jar_id: u64,
    pub recipient: Address,
}

#[contractevent(topics = ["order", "created"])]
pub struct OrderCreated {
    #[topic]
    pub order_id: u64,
    pub amount: i128,
    pub target_rate: i128,
    pub min_effective_rate: i128,
    pub deadline_ts: u64,
    pub fallback: DeadlineFallback,
}

#[contractevent(topics = ["order", "settled"])]
pub struct OrderSettled {
    #[topic]
    pub order_id: u64,
    pub rate: i128,
    pub effective_rate: i128,
    /// Pesos locked into the jars (USDC amount x effective rate).
    pub peso_amount: i128,
    pub allocations: Vec<Allocation>,
    /// SHA-256 of the off-chain Travel-Rule attestation for this payout.
    pub attestation_hash: BytesN<32>,
}

#[contractevent(topics = ["order", "refunded"])]
pub struct OrderRefunded {
    #[topic]
    pub order_id: u64,
    pub amount: i128,
}

#[contractevent(topics = ["order", "cancelled"])]
pub struct OrderCancelled {
    #[topic]
    pub order_id: u64,
    pub amount: i128,
}

#[contractevent(topics = ["receipt", "recorded"])]
pub struct ReceiptRecorded {
    #[topic]
    pub jar_id: u64,
    pub hash: BytesN<32>,
    pub category: ReceiptCategory,
    pub role: UploaderRole,
    pub replaces_hash: Option<BytesN<32>>,
}

#[contractevent(topics = ["override", "requested"])]
pub struct OverrideRequested {
    #[topic]
    pub override_id: u64,
    pub source_jar_id: u64,
    pub target_jar_id: u64,
    pub amount: i128,
    pub expires_ts: u64,
}

#[contractevent(topics = ["override", "approved"])]
pub struct OverrideApproved {
    #[topic]
    pub override_id: u64,
    pub by_cosigners: bool,
}

#[contractevent(topics = ["override", "declined"])]
pub struct OverrideDeclined {
    #[topic]
    pub override_id: u64,
}

#[contractevent(topics = ["override", "expired"])]
pub struct OverrideExpired {
    #[topic]
    pub override_id: u64,
}

#[contractevent(topics = ["vault", "pq_guardian"])]
pub struct PqGuardianSet {
    pub guardian: Option<Address>,
}

#[contractevent(topics = ["vault", "freeze"])]
pub struct FreezeSet {
    pub frozen: bool,
}

#[contractevent(topics = ["vault", "assigned"])]
pub struct PesosAssigned {
    #[topic]
    pub jar_id: u64,
    pub amount: i128,
}

#[contractevent(topics = ["vault", "recovered"])]
pub struct UsdcRecovered {
    pub amount: i128,
}
