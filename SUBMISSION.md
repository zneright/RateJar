# RateJar: submission draft (Stellar Hacks: Full Orbit)

Fill in the `<…>` placeholders before submitting. Everything else is taken from this repo and the live Testnet deployment.

---

**Project name:** RateJar

**One-liner:** Send money home when the peso rate is right, and have it land straight in your family's budget jars.

**Links**

- Live app: https://rate-jar.vercel.app
- Demo video: `<video URL>`
- Repo: https://github.com/zneright/RateJar
- Demo vault on Stellar Expert: https://stellar.expert/explorer/testnet/contract/CBZYHJ5CGWLY55DVBGENAABT56MIUPA3FXCLMUYXQYUWYLOQ3LXGRKXU

---

## The problem

Millions of Filipino families live on money sent home from abroad (*padala*). Two things go wrong every month:

1. **Timing.** The peso rate moves every day. Sending on a bad day costs the family real money, and nobody wants to watch rates.
2. **Budgeting.** The money arrives as one lump. Tuition, bills and the emergency fund compete with everything else, and the sender abroad can't see where it went.

## What RateJar does

- **Pick your rate.** The sender locks USDC and says "send when $1 reaches ₱64.55." They can cancel any time for a full refund.
- **A guard that fails closed.** An on-chain `oracle_guard` takes the median of at least two signed price sources. It refuses stale prices, sudden jumps, out-of-band values and any rate below the order's own floor after fees. A ₱95 glitch can't send your money.
- **Straight into jars.** When the rate comes, anyone can trigger the order. The vault splits it into the family's jars (Groceries, Tuition, Utilities, Emergency), and each jar has its own CAP-84 `W...` address.
- **Family rules on-chain.** Tuition is locked to the sender's approval. Everyday jars allow one-time overrides. The Emergency jar has a 2-of-2 co-signer fast lane with a monthly cap that the contract enforces (`FastLaneCapExceeded`).
- **Receipts without PII.** Family members upload bills and receipts, which are encrypted in the browser. Only SHA-256 fingerprints go on-chain, and tampering is detected. Every settlement carries a Travel-Rule attestation hash.
- **Real accounts, one vault per family.** Every person signs their own actions from their own phone: a passkey wallet or a one-tap Testnet account. The server pays fees but can't sign for anyone.
- **Post-quantum lock (CAP-87).** A family can require a second, ML-DSA-65 signature before anyone changes who a jar pays out to. A stolen Ed25519 key alone can't redirect the money.

## Protocol 30 features used

| Feature | Where |
|---|---|
| **CAP-84** muxed contract addresses | Every jar is a `W...` address: the vault's `C...` address plus a `u64` jar id. Deposits accept a `MuxedAddress`, key storage by `.address()` and route by `.id()`. |
| **CAP-87** ML-DSA verification | `pq_guardian` verifies ML-DSA-65 signatures with `ml_dsa_65_verify` in `__check_auth`. The vault requires it for payout changes, unfreezing and changing the lock. |
| **CAP-88** faster closes | Price staleness, order deadlines and override expiries are ledger-time checks. |
| Smart accounts + passkeys | `smart-account-kit` 0.11.1 with OpenZeppelin stellar-accounts v0.8.0. Passkey wallets can be jar recipients and sign household actions. |
| SEP-40 oracle | Reflector Testnet adapter plus two Ed25519-signed relays, combined by a median in `oracle_guard`. |

## Try it in two minutes

1. Open the live app and tap **Explore the demo family**.
2. Click **Judge Playground → Run all 6**. Each proof is a real Testnet transaction: target hit and split, glitch blocked, deadline fallback, over-limit pull blocked, receipt tamper detected, and a one-time override.
3. Tap **Make my own family →** to create an account, get test money, deploy your own vault, invite someone from a second phone, and turn on the post-quantum lock.

## What's real and what's simulated

Real on Testnet: all contracts, every transaction, the oracle guard, the per-family vaults, the signatures, and the ML-DSA verification.

Simulated, and labeled as such in the app:

- the ₱95 glitch and forced target prices in the Judge Playground;
- the one-byte receipt tamper;
- the generated test bills;
- the two price relays, which this project's server runs because Reflector Testnet has no PHP feed yet.

Tokens are TUSDC, a labeled test asset. See the README's "Honest disclosures" section.

## Business model

RateJar earns a disclosed share of the cash-out partner's spread on settled volume (never a hidden FX markup), plus a family plan for extra jars and co-signers, and paid merchant receipt links for schools and utilities.

## Built with

Rust / soroban-sdk 30.0.0, stellar-cli 30.0.1, @stellar/stellar-sdk 17.4.0, smart-account-kit 0.11.1, @noble/post-quantum, React 19, Vite 8, Tailwind CSS v4, Express, SQLite.

## Team

`<names / handles>`
