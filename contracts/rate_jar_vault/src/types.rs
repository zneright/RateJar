use soroban_sdk::{contracterror, contracttype, Address, BytesN, Vec};

/// Vault errors use codes 1–99; `oracle_guard` errors start at 100, so a
/// decoded `Error(Contract, #n)` always names exactly one variant.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    Unauthorized = 1,
    Frozen = 2,
    InvalidAmount = 3,
    JarNotFound = 4,
    TooManyJars = 5,
    InvalidJarAddress = 6,
    MissingJarId = 7,
    InvalidSplits = 8,
    InvalidRate = 9,
    InvalidSpread = 10,
    InvalidDeadline = 11,
    OrderNotFound = 12,
    OrderNotPending = 13,
    TargetNotReached = 14,
    EffectiveRateBelowFloor = 15,
    InsufficientJarBalance = 16,
    DuplicateReceipt = 17,
    ReceiptNotFound = 18,
    ReceiptAlreadyRevised = 19,
    ReceiptJarMismatch = 20,
    OverrideNotFound = 21,
    OverrideNotPending = 22,
    OverrideExpired = 23,
    OverrideNotExpired = 24,
    OwnerApprovalRequired = 25,
    InvalidApprovers = 26,
    FastLaneCapExceeded = 27,
    InvalidCosigners = 28,
    SameJar = 29,
    ArithmeticOverflow = 30,
    OracleUnavailable = 31,
    InvalidConfig = 32,
    /// The FX partner could not deliver the pesos (allowance or balance).
    PartnerLiquidityUnavailable = 33,
    /// Every token the vault holds already belongs to a jar or an order.
    NothingUnassigned = 34,
}

/// Who may approve a one-time override out of a jar.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum TrustTier {
    /// Tuition / rent / savings: the OFW owner must approve.
    Locked,
    /// Groceries / utilities: the OFW owner approves one-time overrides.
    Everyday,
    /// Medical / urgent: the owner, or both registered family co-signers
    /// within the jar's monthly fast-lane cap.
    Emergency,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum JarKind {
    Groceries,
    Tuition,
    Utilities,
    Emergency,
    Rent,
    Savings,
    Medical,
    Other,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Jar {
    pub id: u64,
    pub kind: JarKind,
    pub tier: TrustTier,
    /// Family wallet that claims from this jar.
    pub recipient: Address,
    /// Token units allocated to this jar and not yet claimed.
    pub balance: i128,
    /// Co-signer fast-lane cap per 30-day window, in token units (0 = none).
    pub fast_lane_cap: i128,
    pub fast_lane_used: i128,
    pub fast_lane_window_start: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Split {
    pub jar_id: u64,
    pub bps: u32,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum DeadlineFallback {
    /// At the deadline, settle at the current validated rate if it still
    /// clears `min_effective_rate`; otherwise refund.
    SendAtCurrent,
    /// At the deadline, refund in full.
    Refund,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum OrderStatus {
    Pending,
    Settled,
    Refunded,
    Cancelled,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub id: u64,
    pub owner: Address,
    pub amount: i128,
    /// Mid-market PHP per USD that arms the order (scaled 10^7).
    pub target_rate: i128,
    /// Remittance partner spread, deducted from the mid-market rate.
    pub partner_spread_bps: u32,
    /// Lowest acceptable PHP per USD after the spread (scaled 10^7).
    pub min_effective_rate: i128,
    pub splits: Vec<Split>,
    pub deadline_ts: u64,
    pub fallback: DeadlineFallback,
    /// SHA-256 of the signed off-chain Travel-Rule attestation.
    pub attestation_hash: BytesN<32>,
    pub status: OrderStatus,
    pub created_ts: u64,
    /// Mid-market and effective rates at settlement (0 until settled).
    pub settled_rate: i128,
    pub effective_rate: i128,
    /// Pesos credited to the jars at settlement (0 until settled).
    pub peso_amount: i128,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum ReceiptCategory {
    Groceries,
    Tuition,
    Utilities,
    Medical,
    Other,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum UploaderRole {
    Family,
    Merchant,
}

/// On-chain receipt record. The file itself is AES-256-GCM ciphertext held
/// off-chain; only its SHA-256 and non-personal metadata live here.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub hash: BytesN<32>,
    pub jar_id: u64,
    /// Approximate amount, in token units, for display only.
    pub amount_hint: i128,
    pub category: ReceiptCategory,
    pub role: UploaderRole,
    pub replaces_hash: Option<BytesN<32>>,
    pub superseded_by: Option<BytesN<32>>,
    pub recorded_ts: u64,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum OverrideStatus {
    Pending,
    Approved,
    Declined,
    Expired,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OverrideRequest {
    pub id: u64,
    pub requester: Address,
    pub source_jar_id: u64,
    pub target_jar_id: u64,
    pub amount: i128,
    /// SHA-256 of the encrypted note.
    pub note_hash: BytesN<32>,
    /// Optional recorded receipt (an encrypted bill) backing the request.
    pub bill_receipt_hash: Option<BytesN<32>>,
    pub status: OverrideStatus,
    pub created_ts: u64,
    pub expires_ts: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfig {
    /// The OFW sender: creates jars and orders, approves overrides.
    pub owner: Address,
    /// Testnet USDC (SAC) or another SEP-41 token: what orders escrow.
    pub token: Address,
    /// Peso token (SEP-41) that jars hold once an order settles.
    pub peso_token: Address,
    /// Cash-out / FX partner: at settlement it receives the USDC and pays
    /// the pesos at the oracle-validated effective rate, from an allowance
    /// it has granted this vault.
    pub fx_partner: Address,
    pub oracle_guard: Address,
    /// Server account allowed to record merchant receipts from scoped
    /// single-use upload links.
    pub receipt_recorder: Address,
    pub frozen: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Allocation {
    pub jar_id: u64,
    pub amount: i128,
}
