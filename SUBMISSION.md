# RateJar: DoraHacks BUIDL text (Stellar Hacks: Full Orbit)

Copy each section into the matching DoraHacks field. Fill in the two `<…>` placeholders (video link, team) first.

---

**Project name:** RateJar

**Tagline:** The right rate, in the right jar.

**One-liner (short description field):** An overseas Filipino worker locks dollars at the peso rate they want. When a fail-closed, two-source oracle confirms that rate on-chain, the dollars become pesos in the same transaction and land in named jars that each family member claims and cashes out themselves.

**Links**

- Live app: https://rate-jar.vercel.app (tap **Explore the demo family**, then **Judge Playground → Run all 6**)
- Repo: https://github.com/zneright/RateJar ("How to run" is in the README; `AGENTS.md` has the short version)
- Demo video (2:38): `<YouTube link>`
- A full family run on Stellar Expert: https://stellar.expert/explorer/testnet/contract/CCRQYHYGYNGTBCDS5YR7JFH4LYQXJISFPP24TXAFETZI5NRGA22GA7P2

---

## Who it's for

Overseas Filipino workers (OFWs) and the families they support. The Philippines received about $38 billion in personal remittances (*padala*) in 2024 (Bangko Sentral ng Pilipinas), and most of it pays for the same few things every month: tuition, groceries, bills and an emergency fund.

## The problem

1. **Timing.** The peso rate moves every day. Sending on a bad day costs the family real money, so senders end up watching rates at 3 a.m.
2. **One lump.** The money arrives in one go, and tuition competes with everything else. The sender abroad can't see where it went.

## What RateJar does

1. **Pick your rate.** The sender locks dollars and says "send when $1 reaches ₱64.80", or sends right away. They can cancel any time for a full refund, and a deadline decides what happens if the rate never comes.
2. **A guard that fails closed.** The on-chain `oracle_guard` takes the median of at least two signed price sources. It refuses stale prices, sudden jumps, out-of-band values, and any rate below the order's own floor after fees. A fake ₱95 price can't move anyone's money.
3. **The rate is locked in pesos.** When the guard confirms the rate, anyone can trigger the order. In that same transaction the vault swaps the dollars for pesos with a cash-out partner at the checked rate. A claim next week pays the same pesos, whatever the peso does.
4. **Named jars, one person each.** Each jar (Tuition, Groceries, Emergency…) has its own CAP-84 `W...` address and pays out to one family member. Each member logs in on their own phone, sees only their own jars, and claims with their own key.
5. **Cash out.** Claimed pesos go to GCash, Maya or a bank through a real Stellar payment to the partner. The final payout is simulated on Testnet and labelled that way.
6. **Safety switches.**
   - **Freeze** stops all sending and claiming if a phone is lost.
   - The Emergency jar has a 2-of-2 fast lane with a monthly cap (`FastLaneCapExceeded`).
   - Family members can ask for a one-time override, which moves exactly once.
   - An optional **CAP-87 post-quantum lock** (ML-DSA-65) must also sign before anyone adds a jar or changes who one pays out to.
7. **Receipts without personal data.** Bills and receipts are encrypted in the browser. Only SHA-256 fingerprints go on-chain, and tampering is detected.

## What's new for Stellar

A conditional USD→PHP swap that only an on-chain, fail-closed oracle guard can release, paid straight into per-person CAP-84 jar addresses, in one transaction.

## Protocol 30 and 2026 features used

| Feature | Where |
|---|---|
| **CAP-84** muxed contract addresses | Every jar is a `W...` address (vault `C...` + `u64` jar id). Deposits accept a `MuxedAddress`; storage is keyed by `.address()` and routed by `.id()`. |
| **CAP-87** ML-DSA verification | `pq_guardian` checks ML-DSA-65 signatures in `__check_auth`; the vault requires it for payout changes, new jars, unfreezing and changing the lock. |
| **CAP-88** faster closes | Price staleness, order deadlines and override expiries are ledger-time checks. |
| Smart accounts and passkeys | `smart-account-kit` 0.11.1 with OpenZeppelin stellar-accounts v0.8.0. Passkey wallets can be jar recipients and sign household actions. |
| SEP-40 oracle | Reflector Testnet adapter plus two Ed25519-signed relays, combined by median in `oracle_guard`. |
| Fee sponsorship | Families never need XLM. The server pays fees for Testnet accounts; passkey-wallet transactions go through SDF's smart-account relayer proxy (OpenZeppelin Relayer Channels). Neither can sign for anyone. |

## Proof it runs

- **Judge Playground:** six one-click proofs, each a real Testnet transaction:
  1. target hit, swapped and split into jars
  2. ₱95 glitch refused (`RateOutOfBounds #110`)
  3. deadline fallback
  4. over-limit Emergency pull refused
  5. receipt tamper detected
  6. one-time override
- **Transaction hashes:** the README's "Live on Testnet" section lists the contract IDs and transaction hashes, including a full family run from 2026-12-22: vault deployed, jars made, $100 → ₱6,420.15 split into jars, daughter's own claim, freeze.
- **Tests:** 76 contract tests (including a 480-step money-conservation check) and 13 server tests, run by GitHub Actions CI on every push.

## What's real and what's simulated

**Real on Testnet:**
- all contracts, every transaction, the oracle guard
- the swap and jars in one transaction
- each person's own signature
- the ML-DSA verification

**Simulated, and labelled in the app and README:**
- The test dollars (TUSDC) and test pesos (TPHP): Stellar Testnet has no peso stablecoin.
- The cash-out partner: the server's account plays that role.
- The GCash, Maya and bank payout.
- The two price relays: this project's server runs them, because Reflector Testnet has no PHP feed yet.
- Forced rate moves and the ₱95 glitch in the Judge Playground and the demo video.

## Business model

RateJar earns a disclosed share of the cash-out partner's spread on settled volume (never a hidden FX markup), plus a family plan for extra jars and co-signers. Live, the partner would be a licensed peso anchor using SEP-24 and SEP-31.

## Built with

Rust / soroban-sdk 30.0.0, stellar-cli 30.0.1, @stellar/stellar-sdk 17.4.0, smart-account-kit 0.11.1, OpenZeppelin stellar-accounts v0.8.0, @noble/post-quantum, React 19, Vite 8, Tailwind CSS v4, three.js, Express, SQLite.

## Team

Solo builder: **zneright** ([GitHub](https://github.com/zneright)). Contracts, server, web app, design and the demo video were all built by one person during the hackathon.
