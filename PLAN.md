# RateJar — Build Plan

Hackathon: **Stellar Hacks: Full Orbit** (Protocol 30 "Bell")
Deadline: **Dec 29, 2026 12:00 PM UTC-8** (Dec 30, 4:00 AM PHT)

Progress is tracked with checkboxes below. Each finished phase gets `[x]` and a short completion note.

---

## 1. Product overview

**Pitch:** An automated target-rate remittance (*padala*) vault on Stellar. It locks Testnet USDC, validates `USD/PHP` through a fail-closed multi-source oracle guard, and splits funds automatically into household budget jars (`Groceries`, `Tuition`, `Utilities`, `Emergency`) using Protocol 30 `W...` muxed contract addresses. It adds client-side encrypted receipts (family uploads and single-use merchant QR uploads), one-time family override requests, and Travel-Rule-ready settlement attestation hashes.

### Full Orbit '26 Mixtape tracks

1. **Protocol 30 `CAP-84`** (`W...` muxed contract addresses): one vault, a unique `W...` slot per household jar.
2. **Protocol 30 `CAP-88`** (millisecond close times): oracle staleness, order deadlines, 48-hour override expiries.
3. **`smart-account-kit` v0.8.0 + WebAuthn passkeys + OpenZeppelin Relayer Channels**: seedless login, gasless claims, capped `spending-limit-policy`, 2-of-2 `threshold-policy` emergency co-signing.
4. **Multi-oracle SEP-40 price guard**: Reflector Testnet Fiat + Ed25519-signed secondary FX relay (median, staleness, deviation, max jump, execution price floor).
5. *Optional stretch (Phase 5 only if core is rock-solid):* Protocol 30 `CAP-87` (`ML-DSA-65` via `@noble/post-quantum`), strictly for `emergency_freeze` / `set_jar_recipient`.
6. *Optional bonus (Phase 6):* `stellar-registry-cli` publish to the `unverified/` hackathon channel.

### Core features

- **Target-rate padala orders**
  - Amount (USDC), target rate (mid-market), `partner_spread_bps` buffer.
  - UI shows both the mid-market rate and estimated net PHP (`min_effective_rate`).
  - Jar split allocator that must total 100%.
  - Mandatory `deadline_ts` fallback: `SendAtCurrent` or `Refund`.
  - One-tap `cancel_order` (100% refund while Pending).
  - **Permissionless** `trigger_order(order_id)` so anyone (or a keeper) can fire valid orders safely.
- **Three jar trust tiers**
  - `Locked` (Tuition / Rent / Savings): OFW passkey always required for overrides.
  - `Everyday` (Groceries / Utilities): OFW passkey for one-time overrides.
  - `Emergency` (Medical / Urgent): capped monthly fast lane (for example ₱2,000/month equivalent), approvable by either the OFW passkey OR 2-of-2 distinct registered family co-signers (`threshold-policy`).
- **Privacy-first receipts (family and merchant QR)**
  - Browser-side Web Crypto `AES-256-GCM` encryption with per-jar keys. Ciphertext is stored off-chain (`server/storage-blobs/`, optional Supabase Storage adapter).
  - On-chain data is ONLY: `SHA-256` hash, `jar_id`, amount hint, category enum (`GROCERIES`, `TUITION`, `UTILITIES`, `MEDICAL`, `OTHER`), uploader role (`Family` / `Merchant`), optional `replaces_hash`.
  - Live in-browser `SHA-256` check: `Verified On-Chain` vs `Hash Mismatch — Altered File`.
  - Append-only revisions (`replaces_hash`, aligned with BIR `RMC No. 98-2026`).
  - Crypto-shred delete (aligned with PH DPA `R.A. 10173` and `NPC AO 2020-032`).
  - Single-use scoped merchant upload QR/link (`/upload/:token`) tied to one payout/jar, with zero access to balances, other jars, or past receipts.
- **Family override requests**
  - Family submits `source_jar_id -> target_jar_id`, `amount`, encrypted note (`note_hash`), optional encrypted bill (`bill_receipt_hash`).
  - Auto-expires in 48 hours (`CAP-88`).
  - Approval executes ONCE, without altering recurring monthly splits or spending limits.
- **Travel-Rule attestation stub**
  - Addresses Philippine BSP `Circular 1108`, `M-2023-042`, `Circular 1206`, and Coins.ph's Nov 19, 2026 self-custody cutoff.
  - Binds a signed off-chain counterparty attestation (`FAMILY_SUPPORT`, partner ID, hashed parties) and writes ONLY its `SHA-256` hash on-chain.

---

## 2. Pinned tech stack

| Layer | Pin |
|---|---|
| Network | Protocol 30 Testnet, RPC `https://soroban-testnet.stellar.org` |
| Contracts | `soroban-sdk = "30.0.0"` |
| CLI | `stellar-cli = "30.0.1"` |
| JS SDK | `@stellar/stellar-sdk = "17.4.0"` |
| Node | `22.12+` |
| Smart accounts | `github.com/stellar/smart-account-kit` npm **0.11.1** with the OpenZeppelin stellar-accounts **v0.8.0** contracts (decided 2026-12-19; NOT archived `kalepail/smart-account-kit`) |
| Oracle sources | Two Ed25519-signed relays (two independent FX APIs) + live Reflector adapter (decided 2026-12-19) |
| Gas relayer | OpenZeppelin Relayer Channels `https://channels.openzeppelin.com/testnet` (never archived LaunchTube) |
| Oracle | Reflector Testnet Fiat `CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W` |
| Token | Circle Testnet USDC issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` (or a clean SEP-41 Test USDC fallback, clearly disclosed) |
| Backend (`server/`) | Express + TypeScript + `better-sqlite3` (zero-cloud local default) + local ciphertext blob store `server/storage-blobs/` with optional Supabase Storage toggle |
| Frontend (`web/`) | React 19 + Vite 8 + TypeScript + Tailwind CSS v4 (`@tailwindcss/vite`, `@theme`), `lucide-react`, `recharts`, `qrcode.react`, native Web Crypto (`crypto.subtle`) |

Smart-account Testnet contracts (OpenZeppelin stellar-accounts v0.8.0 set, verified on-chain in `PREFLIGHT.md`):

- Smart account: deployed per user from WASM `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1` (the brief's `CC4MVWB4…` is one rehearsal wallet instance, not a shared contract)
- Spending-limit policy: `CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5` (the brief's `CAUYXA4K…` is the non-default rehearsal deployment)
- Threshold policy: `CAZ2WFUDXGX265LOEARFEOYYUL6F4BYWXZLGUAWZNJY3MRFPNLSZVS4S`
- WebAuthn verifier: `CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F`
- Ed25519 verifier: `CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4`
- Circle Testnet USDC SAC: `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (7 decimals)

---

## 3. Security guardrails (non-negotiable)

1. **`CAP-84`:** accept `MuxedAddress` on deposits; extract the underlying `Address` via `.address()` for storage keys (NEVER key maps by `W...`); route by `u64 jar_id` from `.id()`.
2. **`GHSA-jpg9-m7w4-c7wc`:** never register a `C...` contract address as a `Delegated` signer. Use `External` verifier signers or `G...` keys only.
3. **`spending-limit-policy`:** max 815 rolling entries; never attach `CreateContractExternalRef` (`#3227`).
4. **RPC `30.0.1` error decoder:** parse diagnostic events from simulation/tx responses in TypeScript so real errors (`SpendingLimitExceeded (#3221)`, `OracleJumpTooHigh`, `OverrideExpired`, `EffectiveRateBelowFloor`, `FastLaneCapExceeded`) show cleanly instead of a generic `InvalidAction`.
5. **Zero PII on-chain.**
6. **Secrets never tracked:** `.env`, `*.db`, `*.sqlite`, `server/storage-blobs/`, and any `S...` Stellar secret key stay gitignored.
7. **No silent fakes:** anything simulated for Testnet (secondary FX relay, demo spike buttons, simulated merchant invoices) is badged in the UI and disclosed in `README.md`.

---

## 4. UI design system (strict for Phases 4 and 5)

Understated, institutional dark-mode fintech (Mercury / Linear / Wise dark-mode quality), warmed by the logo's emerald and amber. No neon purple/pink gradients, no glowing shadows, no decorative blobs, no emoji clutter.

**Brand.** Logo: `web/public/brand/ratejar-logo.png` — a deep emerald jar body (`#134237`) with a tilted warm amber lid (`#E08A2E`). The symbol is redrawn as vector in `web/src/components/BrandMark.tsx` with **no embedded lettering**. Anywhere a lockup is needed (sidebar header, mobile top bar, passkey wallet card, merchant upload header), `<BrandLockup />` puts the mark next to live HTML text "RateJar" in the brand sans. On dark surfaces the body uses `#22A07B` for contrast (`tone="dark"`, default); `tone="light"` keeps the original `#134237`. Favicon: `web/public/favicon.svg`, the mark on a `#11161F` rounded tile.

**Palette (`@theme` tokens)**

| Token | Value |
|---|---|
| Canvas | `#0A0D12` |
| Card | `#11161F` |
| Elevated / input | `#171D29` |
| Hairline border | `1px solid #232B3A` (hover `#313C50`) |
| Text primary / secondary / muted | `#F3F5F8` / `#9AA4B2` / `#667085` |
| Brand emerald (`brand`) | `#134237` — logo colour, dark surface tint only |
| Brand emerald bright (`brand-bright`, `action`) | `#22A07B` — primary financial actions (canvas text), focus ring, mark on dark |
| Brand amber (`amber`, `pending`) | `#E08A2E` — target-rate highlights, armed orders, pending states |
| Verified / active | `#10B981` |
| Blocked / tampered | `#EF4444` |
| Primary CTA (non-financial) | `#F3F5F8` with `#0A0D12` text |

**Typography.** One sans, `Inter`, for the wordmark, headings, navigation, buttons and body copy. One mono, `JetBrains Mono` with `tabular-nums` (`.num` / `.mono`), for FX rates, balances, percentages, timestamps, Stellar addresses and tx hashes (only the figure, not surrounding prose). Type scale tokens in `web/src/index.css`, shared by all views and the Judge drawer:

| Token | Size / line-height / weight | Use |
|---|---|---|
| `text-wordmark` | 15 / 18 / 650, -0.01em | "RateJar" beside the mark |
| `text-page-title` | 20 / 28 / 600, -0.015em | Page `h1` |
| `text-card-title` | 14 / 20 / 600 | Card and modal titles |
| `text-kpi` | 28 / 36 / 600, -0.03em (mono) | KPI figures, jar balances |
| `text-body` | 14 / 20 | Body copy |
| `text-cell` | 13 / 20 | Table cells, secondary lines |
| `text-label` | 12 / 16 / 500 | Form and stat labels |
| `text-badge` | 12 / 16 / 500 | Pills and badges |
| `text-caption` | 11 / 16 | Fine print |

**Layout:** slim fixed left sidebar (`232px` desktop; drawer / bottom nav on mobile) with `Overview`, `Family Jars`, `Receipts`, `Overrides`. Top bar: Testnet pill, role switcher (`OFW Sender` / `Family Member` / `Co-Signer`), passkey wallet chip, `Judge Playground` drawer trigger. `24px` card padding, `20px` grid gaps, crisp empty states, clean loading skeletons.

---

## 5. Six-phase roadmap

### [x] PHASE 1 — Preflight checks, workspace scaffold and docs

> **Done 2026-12-19.** Findings in `PREFLIGHT.md`. Monorepo scaffolded; `cargo test` (2 scaffold tests), `npm install` and `npm run check` pass. Open before Phase 2: (1) local `stellar` CLI is 26.0.0 — soroban-sdk 30 refuses WASM builds below CLI 30, so upgrade to 30.0.1; (2) Reflector Testnet has **no PHP feed** — choose the oracle fallback; (3) `smart-account-kit` npm 0.8.0 requires stellar-sdk 16.x — recommended switch to kit 0.11.1 with the stellar-accounts v0.8.0 contracts; the brief's wallet/spending-limit IDs are rehearsal instances, replaced by canonical IDs.

- [x] Check local `stellar -V`, `node -v`, `rustc --version`, and the `wasm32v1-none` target.
- [x] Query Reflector Testnet Fiat oracle live to confirm whether `PHP` returns a valid SEP-40 `lastprice` (document denomination, decimals, fallback plan).
- [x] Inspect `stellar/smart-account-kit` v0.8.0 docs for exact Testnet contract IDs (wallet, spending-limit, threshold, WebAuthn verifier) and signer auth digest compatibility.
- [x] Derive the Testnet Circle USDC SAC contract ID; save all findings to `PREFLIGHT.md`.
- [x] Scaffold monorepo (`package.json`, `contracts/Cargo.toml` pinning `soroban-sdk = "30.0.0"`, `contracts/oracle_guard/`, `contracts/rate_jar_vault/`, `server/`, `web/`, `scripts/`, `.env.example`, `.gitignore`, `AGENTS.md`).
- [x] Confirm clean install/check, mark Phase 1 done, stop with handoff and git commands.

### [x] PHASE 2 — Soroban contracts (`oracle_guard` + `rate_jar_vault`) and unit tests

> **Done 2026-12-19.** `stellar contract build` (CLI 30.0.1) passes with 0 warnings: oracle_guard.wasm 17,686 B, rate_jar_vault.wasm 35,946 B. 57 tests: 20 oracle_guard, 36 vault, 1 vault + real guard integration; clippy clean). Deviations from the original brief, with reasons:
> - `init` → `__constructor`: it runs once, atomically at deploy, so there is no init call that could be repeated or front-run.
> - `deposit_to_jar(from: MuxedAddress, jar: MuxedAddress, amount)`: the jar is picked from the **destination** `W...` address's mux id, not the sender's; `from` may also be muxed.
> - CAP-88: contracts only see whole-second ledger time, so staleness, deadlines and the 48h expiry are in seconds (see `PREFLIGHT.md` §5).
> - Guard errors are numbered from 100 and vault errors from 1–99, so a decoded `Error(Contract, #n)` always maps to exactly one error (e.g. `OracleJumpTooHigh` = #109).

- [x] `contracts/oracle_guard`: `Sep40` + `SignedRelay` sources (Ed25519 via `ed25519_verify`), `get_validated_rate` handling `Option::None`, checked `i128` inversion for USD/PHP, median, staleness, max deviation, max jump, fail-closed `#[contracterror]` variants.
- [x] `contracts/rate_jar_vault`: `init` (re-init guarded), `create_jar`, `set_emergency_cosigners`, `deposit_to_jar(from: MuxedAddress, amount)` (`CAP-84`), `create_order` (splits == 10_000 bps), `cancel_order` (100% refund), permissionless `trigger_order` (applies `partner_spread_bps`, checks target OR deadline fallback + `min_effective_rate`, zero-stroop-loss split, emits `attestation_hash`), `claim_from_jar`, `record_receipt` (no duplicates, validates `replaces_hash`), `request_override` (+48h expiry), `approve_override` (tier-checked; one-time only, recurring splits untouched), `decline_or_expire_override`, `set_jar_recipient`, `emergency_freeze`. Emit events and extend TTLs.
- [x] Audit against Soroban pitfalls (auth, overflow, TTLs, panics, re-init) and write `cargo test` suites for every happy and failure path: target hit, ₱95 spike, stale feed, below floor, deadline `SendAtCurrent` and `Refund`, cancel refund, duplicate receipt + `replaces_hash`, Locked override blocked, Emergency 2-of-2 pass and over-cap fail, >48h expiry.
- [x] `cargo test` and `stellar contract build` pass with zero warnings; mark Phase 2 done; stop with handoff and git commands.

### [x] PHASE 3 — Testnet deployment, bindings, backend (`server/`) and smoke test

> Done 2026-12-19 (code complete; the live Testnet deploy and `npm run smoke` are run by the user). Server builds and type-checks cleanly; 6/6 decoder tests; every API route exercised locally on a temp DB. A new cross-language test pins the relay payload bytes between `oracle_guard` and `server/src/oracleRelay.ts` (contracts now 58 tests, clippy 0 warnings). Notes: two relays (`relay_a` = frankfurter/ECB, `relay_b` = open.er-api) each with its own Ed25519 key; Reflector stays registered as a source. Keys come from Stellar CLI identities by default, so no secret needs to live in `.env`. The order `attestation_hash` is the SHA-256 of a signed canonical JSON with hashed parties only. Merchant links store only the token's SHA-256 and claim atomically. **Live on Testnet (TOKEN_MODE=test):** oracle_guard `CADGF5ZOJKNOW7J56V7WREHPJZATVUXA37S3STPZOFSLVBTCYOHZYZSS`, rate_jar_vault `CBZYHJ5CGWLY55DVBGENAABT56MIUPA3FXCLMUYXQYUWYLOQ3LXGRKXU`, TUSDC `CCZMHHEBP62Q22M74VAXW7OPLPOAMKM7W4FI3ADEXASPCWIHP4TODVP3`; `npm run smoke` passed all 9 steps. The ₱95 spike is stopped by the ₱40–₱90 sanity band (`RateOutOfBounds #110`) before the jump check (`#109`).

- [x] Idempotent `scripts/deploy-testnet.sh`: deploys both contracts, registers Reflector + keeper Ed25519 pubkey, generates TS bindings into `bindings/`, prints contract IDs + Stellar Expert links.
- [x] `server/` (Express + TS + `better-sqlite3`): `db.ts` (non-PII metadata), `storage.ts` (local blobs + optional Supabase), `oracleRelay.ts` (live USD/PHP poller with cached fallback, Ed25519 signing, `ENABLE_DEMO_CONTROLS=true`-gated simulation endpoints), `keeper.ts` (permissionless `trigger_order` and `decline_or_expire_override`), `errorDecoder.ts` (RPC diagnostic event parser), `index.ts` (`/api/health`, `/api/fx/*`, `/api/attestations`, `/api/receipts/*` incl. crypto-shred DELETE and demo 1-byte tamper toggle, `/api/merchant/*` single-use scoped upload, `/api/demo/*`).
- [x] `scripts/smoke-demo.ts`: live end-to-end Testnet flow printing clickable Stellar Expert tx hashes.
- [x] `server/` builds cleanly; mark Phase 3 done; stop with handoff (`.env`, OZ Relayer key, deploy and smoke-test steps) and git commands.

### [x] PHASE 4 — Dark-mode fintech frontend (`web/`)

> Done 2026-12-20. `npm run build` passes; views lazy-load (merchant page ~4 kB + core; the ~820 kB passkey SDK chunk loads only on use). Wallet layer: real passkey smart account via smart-account-kit 0.11.1 (stellar-accounts v0.8.0 build, kit relayer proxy -> OpenZeppelin Relayer Channels), used to claim from a jar after the owner links it as recipient; every other role action is signed by a server-held **Demo Testnet Key** (`/api/demo/act`, only with `ENABLE_DEMO_CONTROLS=true`, badged on each action; keys never reach the browser). Receipts use a per-file AES-256-GCM data key wrapped by a non-extractable per-jar key in IndexedDB; crypto-shred deletes the wrapped key. New server routes: `/api/state`, `/api/chain/receipt/:hash`, `/api/orders/:id/trigger`, `/api/notes`, `/api/demo/roles`, `/api/demo/act`. Checked live in the browser: deposit via `W...` address, encrypted receipt upload + on-chain record + "Verified On-Chain", decrypted preview, 1-byte tamper -> "Hash Mismatch — Altered File", mobile merchant page. Jars are family-defined: OFW sender creates only the jars needed (up to 8) from Family Jars, via a one-line prompt ("rent, groceries and medicine for Lola") that a transparent in-browser keyword planner (English + Tagalog, not AI) turns into editable jar/tier/split suggestions; the split seeds the padala form. `deploy-testnet.sh` takes `JARS=none` for an empty vault. Brand refresh 2026-12-21: logo-derived emerald/amber tokens replace the earlier blue CTA and `#F59E0B` amber, `<BrandMark />`/`<BrandLockup />` + new favicon, and a shared type scale (see section 4). Not yet clicked through: on-chain jar creation from the UI, passkey creation/claim (needs a platform authenticator), order creation, override request/approval, merchant upload.

- [x] `web/src/lib/crypto.ts`: Web Crypto `AES-256-GCM` encrypt/decrypt, per-jar key vault + crypto-shredding, `SHA-256` verification.
- [x] `web/src/lib/stellar.ts`: `smart-account-kit` 0.11.1 passkey + OZ Relayer integration (with clearly badged `Demo Testnet Key` fallback when WebAuthn hardware is unavailable), typed contract helpers, Stellar Expert link builders.
- [x] Views:
  - [x] `Overview` (`/`): 3 KPI cards (USD/PHP dual-feed median, Armed Orders, Est. Net PHP after spread), `recharts` rate chart with target line, Create Padala Order form, Active/Settled orders table + one-tap Cancel & Refund + explorer links.
  - [x] `Family Jars` (`/jars`): 2x2 cards (`Groceries`, `Tuition`, `Utilities`, `Emergency Buffer`), trust-tier pill, copyable `W...` address, fast-lane progress bar, Claim CTA, Generate Merchant QR modal (`qrcode.react` + `/upload/:token` + expiry).
  - [x] `Receipts` (`/receipts`): category filters, client-side encrypted dropzone, decrypted preview modal, live `Verified On-Chain` / `Hash Mismatch — Altered File` badges, `Attach Revised Invoice` (`replaces_hash`), Crypto-Shred Delete.
  - [x] `Overrides` (`/overrides`): role-aware family request form (optional encrypted bill) + OFW/Co-Signer approval queue with 48h countdown, decrypted bill preview, one-time Approve / Decline.
  - [x] `MerchantUpload` (`/upload/:token`): standalone mobile-first page, no sidebar/wallet chrome; single-use encrypted invoice upload returning on-chain `SHA-256` confirmation.
- [x] `npm run build` in `web/` passes; mark Phase 4 done; stop with handoff, UI inspection steps and git commands.

### [x] PHASE 5 — Judge Playground drawer and end-to-end verification

> Done 2026-12-21. `JudgeDrawer.tsx` runs six one-click proofs (`web/src/lib/proofs.ts`) as real Testnet transactions signed with the badged Demo Testnet Keys, listing every step with its Stellar Expert link or decoded contract error; "Run all 6" runs them in sequence. All six passed live on Testnet. New simulated control: `POST /api/demo/fx/fixed` makes both relays sign a chosen rate (badged). Fixes found while testing: `invoke()` now surfaces the contract's simulation error before co-signing (it was masked as "no unsigned auth entries"), and a fresh `/api/state` no longer joins a snapshot load that started before the caller's write. Proof 4 uses the vault's on-chain Emergency limit (`FastLaneCapExceeded #27`); the smart-account `SpendingLimitExceeded #3221` path needs a passkey wallet with the spending-limit policy installed and is left as a follow-up. CAP-87 stretch not attempted.

- [x] `web/src/components/JudgeDrawer.tsx` ("Testnet Verification Suite — Simulated Triggers Labeled") with 6 one-click proof cards showing live status, decoded RPC errors/results and Stellar Expert links:
  1. [x] Target rate hit (₱64.55) → auto-split (`W...` jars + Travel-Rule `SHA-256`) — settled at ₱64.55 / ₱63.90 after 1% fee, 0.25 USDC to each `W...` jar
  2. [x] Glitch spike (₱95.00) → blocked (`oracle_guard` fails closed) — `RateOutOfBounds (#110)`, test order refunded. Stale feed is a manual control (takes the guard's 15-minute staleness window)
  3. [x] Deadline fallback (`SendAtCurrent` or `Refund`) — both verified: Refunded, and Settled at the day's rate
  4. [x] Over-cap pull → blocked — Emergency limit 34 USDC, 38 USDC 2-of-2 approval refused with `FastLaneCapExceeded (#27)` (see note on #3221)
  5. [x] Receipt tamper detection (1-byte flip → `Hash Mismatch — Altered File` + Restore → `Verified On-Chain`)
  6. [x] One-time family override (₱1,500 = 23.37 USDC `Emergency → Utilities` + encrypted simulated bill → approved once, moved exactly once, tiers/limits/payout addresses/order splits unchanged, second approval refused `OverrideNotPending (#22)`)
- [x] *Optional stretch* (only if 1–6 pass with zero stability risk): compact `CAP-87` (`ML-DSA-65`) lock toggle via `@noble/post-quantum` for `emergency_freeze` / `set_jar_recipient` (disclose that outer tx envelopes remain Ed25519). Done in Phase 8 for household vaults.
- [x] `cargo test` (58 pass) + full `npm run build` pass; Phase 5 marked done.

### [x] PHASE 6 — Security audit, honest `README.md`, fresh-clone readiness

> Done 2026-12-21. Audit: no `S...` secret, `.env`, database, blob or personal data in any tracked file or in git history; `CLAUDE.md` / `.claude/` stay untracked; no AI co-author lines in commits. Fresh clone (cloned into a temp folder, no `.env`, Stellar CLI off PATH): `npm install` failed on `better-sqlite3` 13.2.0, whose registry manifest forces a from-source `node-gyp` build (needs Visual Studio C++ tools), so the server now pins **12.11.1**, which downloads a prebuilt binary. After that, `npm run dev` (new `scripts/lib/dev.mjs`, starts API + web together) created `server/data/ratejar.db` and `server/storage-blobs/`, served live Testnet state read-only, and answered signing calls with a clear 503 "No signing key". `README.md` written with contract IDs, Judge Playground tx links, mixtape mapping, quickstart, six proofs, business model, the optional `stellar registry publish` command (`unverified/`, not run) and honest disclosures (CAP-88 second resolution, project-run relays, no spending-limit policy / #3221, passkey path not hardware-tested).

- [x] Audit repo for leaked keys (`S...`), `.env`, `*.db`, or PII. Confirm `npm install && npm run dev` creates the SQLite DB and `storage-blobs/` from a clean clone.
- [x] Judge-ready `README.md`: 3-sentence pitch, deployed Testnet contract IDs + Stellar Expert tx links, Full Orbit '26 Mixtape mapping table, 1-command quickstart + 6 Judge Playground proofs, business model, optional `stellar registry publish` command (`unverified/` channel; SEP-58 Docker verification WIP), honest disclosures (Testnet tokens only; Reflector + Ed25519 secondary relay; `smart-account-kit` unaudited warning and `GHSA-jpg9-m7w4-c7wc`; Travel-Rule stub re BSP `Circular 1108` / `M-2023-042` / `Circular 1206` and the Coins.ph Nov 19, 2026 cutoff; DPA `R.A. 10173` / `NPC AO 2020-032` zero-PII and crypto-shredding; simulated merchant invoices aligned with BIR `RMC No. 98-2026`; US `IRC §4475` 1% cash excise scope).
- [x] Mark Phase 6 done; stop with fresh-clone test steps and final git commands.

### [x] PHASE 7 — Real accounts, a vault per household, landing page

Decided 2026-12-21 (after comparing with RateSniper): every person gets their own login and signs their own actions; the shared role switcher stays only for the read-only demo household and the Judge Playground.

- [x] **Logins:** passkey smart-account wallet (`smart-account-kit` 0.11.1) or a one-tap **Quick test account** (Ed25519 key kept in this browser, badged Testnet-only). Server sessions from a signed challenge: an Ed25519 signature for `G...` accounts; for passkey `C...` wallets, a passkey-signed Soroban auth entry that the server checks by simulating it in enforce mode.
- [x] **User-signed, fee-sponsored transactions:** the server builds each vault call with its own key as transaction source (pays the fee); the user signs only their Soroban auth entry in the browser (`authorizeEntry` or the passkey kit). The server can't forge a user's signature, only refuse to submit. Emergency 2-of-2 approvals collect both co-signers' auth entries across two separate accounts before submitting.
- [x] **A vault per OFW household:** on setup the server deploys a new `rate_jar_vault` from the uploaded WASM hash with the OFW as owner (constructor needs no owner auth; deploy fee sponsored, badged). The OFW then creates jars with their own signature. No contract changes.
- [x] **Invites and members:** single-use invite links (QR) for Family Member and Co-Signer; members join with their own account; the OFW makes them a jar's payout person (`set_jar_recipient`) and registers co-signers (`set_emergency_cosigners`).
- [x] **Profiles:** first name per account, stored off-chain only (never on-chain), shown to the household instead of `G...` addresses.
- [x] **Fund button:** Friendbot XLM plus 100 test TUSDC (trustline signed by the user; minted by the test issuer), rate-limited.
- [x] **Landing page** before login: what RateJar does, live rate, a real Testnet transaction, Create account / Explore the demo household.
- [x] Server keeper, receipts, merchant links and state reads work per household vault.
- [x] Builds and tests pass; live check with two accounts in two browser profiles; README updated; stop with handoff.

> Completed 2026-12-21: quick-account sign-in, onboarding, Fund, vault deploy, jar creation, deposit, invite, join and payout-person flows checked in the browser at phone width. A live four-person Testnet run (OFW, family member, two co-signers, plus an outsider) passed: claim, blocked claim on someone else's jar, override request, 2-of-2 approval from two separate accounts, outsider blocked. Fixes found while testing: a per-key send queue plus re-broadcast when Testnet drops a tx, Friendbot for new signer accounts, and refusing requests the caller can't sign. Passkey paths not tested with WebAuthn hardware (disclosed).

### [x] PHASE 8 — Post-quantum lock, hosting, passkey prep, submission draft

Decided 2026-12-21: do the CAP-87 stretch, make the app hostable as one service, prepare the phone passkey check, and draft the submission text.

- [x] **`pq_guardian` contract (CAP-87):** an ML-DSA-65 contract account (`ml_dsa_65_verify` in `__check_auth`, FIPS 204 context `ratejar-pq-lock/v1`) bound to one vault. It authorizes only `set_jar_recipient`, `emergency_freeze` and `set_pq_guardian` on that vault (`NotLockProtected #200` otherwise). 6 tests with real ML-DSA-65 signatures (`ml-dsa` 0.1.3, dev-only).
- [x] **Vault lock:** `set_pq_guardian(Option<Address>)` and `pq_guardian()`. With a guardian set, `set_jar_recipient` and unfreezing (`emergency_freeze(false)`) need the guardian next to the owner; freezing stays one signature. Turning the lock on needs the new guardian (proof of key); swapping or removing needs the current one. 3 new vault tests. The vault isn't upgradable, so this applies to households deployed from the new WASM; the demo vault and older households show "not available".
- [x] **Server + web:** the owner's browser makes the ML-DSA key (`@noble/post-quantum` 0.8.0, seed in `localStorage`), the server deploys a guardian for the public key (fee sponsored) and records only the key's SHA-256; the owner's browser signs the guardian's auth entries; a failed ML-DSA check is reported as such instead of a bare `AuthInvalidAction`. Family Jars has a Post-quantum lock card.
- [x] **Hosting (free tiers only, like RateSniper):** Vercel for the web app (`vercel.json` rewrites `/api/*` to Render, so one origin), Render free plan for the API/keeper/relays (`render.yaml`, Node runtime), SQLite snapshots plus encrypted receipts in a private Supabase Storage bucket (`DB_BACKUP=supabase`: restore on boot, upload every 30 s when changed and on SIGTERM), and `.github/workflows/keep-awake.yml` pinging `/api/health` every 10 minutes. `DEPLOY.md` step by step; `npm run deploy:env` gathers Testnet keys into the gitignored `.env.deploy`. A `Dockerfile` (one container serving app + API, disk at `/data`) stays as an alternative.
- [x] **Passkeys:** RP ID defaults to the hosted domain (optional `VITE_PASSKEY_RP_ID`); phone checklist in README. Hardware test is the user's (needs the hosted HTTPS URL).
- [x] **Submission draft:** `SUBMISSION.md` with placeholders for the hosted URL, video and team.

> Completed 2026-12-21: new vault WASM `f5773ae8…` and guardian WASM `5d2a4cdb…` uploaded to Testnet. Live run on household vault `CBWBNYM5…`: guardian deployed, lock on, payout change with owner + ML-DSA-65 signatures, wrong ML-DSA key refused on-chain, lock off. Also checked in the browser (turn on, turn off). Production mode (`node server/dist/index.js` serving `web/dist`) answered `/`, `/jars`, `/join/:token` and `/api/*` correctly. The Docker image itself wasn't built locally (Docker Desktop's engine didn't start).

### [x] PHASE 9 — Visual identity, landing page, light and dark themes

> Design-only phase: no contract, API, binding or Judge Playground logic changed.

- [x] **Design skills:** installed Anthropic's `frontend-design` (`anthropics/skills`) and Vercel's `web-design-guidelines` (`vercel-labs/agent-skills`, rules pinned at SHA-256 `d246b026…`) into the gitignored `.claude/skills/`, and applied both.
- [x] **Design system "Ledger green":** every colour derives from the logo; the jar's emerald tints the neutrals of both themes and the amber lid marks the target rate. Semantic tokens (`--rj-*` custom properties exposed through Tailwind v4 `@theme inline`) switch on `[data-theme]`: light on `#F3F6F4` / `#FFFFFF`, dark on `#0A0F0D` / `#101816`. Every text colour meets WCAG AA on its surface.
- [x] **Type:** one superfamily, IBM Plex. Plex Sans (variable) for the wordmark, headings, controls, body and numbers (`.num`: tabular figures, slashed zero). Plex Mono (`.mono`) only for `G…`/`C…`/`W…` addresses, hashes and tx ids. Display, headline and lead sizes added to the type scale.
- [x] **Light + dark themes:** an inline script in `web/index.html` sets the theme before first paint (saved choice, otherwise the system setting), so there is no flash; `lib/theme.tsx` holds the toggle, persistence (`localStorage` `ratejar-theme`), follows the system until the user picks, and gives recharts its colours. The toggle is in the landing nav, the app top bar, the setup/invite frame and the merchant page.
- [x] **Brand mark:** `BrandMark` is symbol-only (lid, shoulder band, base band; no lettering), its body follows the theme. Animated variants: `intro` (bands set down, then the lid drops on) and `loop`. New favicon: the mark on an emerald tile.
- [x] **Loading:** `components/SplashScreen.tsx`: about one second, once per browser session, skippable with any key or click, never blocks the app mounting underneath, reduced motion shows the mark at rest; `<Loader />` reuses the looping mark for page loads.
- [x] **Routes:** the public landing page is `/`; the app moved to `/app`, `/app/jars`, `/app/receipts`, `/app/overrides` (old paths redirect). `/app` without an account shows a gate: explore the demo family or log in. The logo always returns to `/`. `/join/:token` and `/upload/:token` are unchanged.
- [x] **Landing page:** sticky nav (sections, theme toggle, log in, open the app); hero with a live rate planner (today's signed-feed median, a draggable target, what the family gets versus today, the split into jars) whose jars are a real-time 3D scene (`components/Jars3D.tsx`, three.js 0.188, lazy chunk loaded only on `/`): glass jars on a shelf, coins drop in and tip the lids open, liquid rises with the split and amount, pointer parallax; paused off screen, static under reduced motion, 2D fallback without WebGL. Sections below tilt up into place once (3D scroll reveal); how it works; safety guarantees with the real guard limits (2 sources, 2% spread, 15-minute staleness, 5% jump); roles; a Judge Playground call to action; footer with Testnet and simulation disclosures.
- [x] **Polish:** themed modals, drawer and toasts (scrim token, `overscroll-behavior: contain`, Escape closes the drawer, `aria-live` toasts), Judge Playground progress meter, skip links, active-nav marker, the orders table no longer wraps, merchant page shows its Simulated badge, fixed a `Pill`/`Button` bug where `hidden` was overridden by `inline-flex`.
- [x] `npm run build` passes; checked in the browser in both themes at desktop and phone widths.

### [x] PHASE 10 — Passkey reliability, invites by email, more than one family

- [x] **Passkey fix:** the sign-in dialog loads the wallet code as soon as it opens, so tapping **Create** or **I have one** opens the WebAuthn prompt at once (before, the ~1 MB download could outlast the browser's user-activation window on a cold load). `NotAllowedError` / "timed out or was not allowed", `InvalidStateError`, `SecurityError` and `NotSupportedError` become plain instructions, with a one-tap fallback to a quick test account. Passkeys get a dated name so several are tellable apart.
- [x] **Modals:** render through a portal on `<body>`, so a blurred sticky top bar can no longer clip them.
- [x] **Invite by email or share:** the invite dialog writes the message for the receiver (who invited them, what the role can do, three steps, expiry) and opens the sender's own email app (`mailto:`), the phone share sheet (Web Share API: Messenger, Viber, SMS…), copy link, or QR. RateJar sends no email and stores no email address.
- [x] **Receiver setup:** `/join/:token` is a three-step checklist (make your account, your first name, join) with "Not you? Use a different account".
- [x] **More than one family, one account:** a family is a named group of jars inside the owner's single vault (`families` + `family_jars` tables, `members.family_id`, `invites.family_id`; existing vaults became one family each). Up to `MAX_FAMILIES_PER_VAULT` = 4, sharing the vault's 8 jars; no contract change, because each order's `splits` name only that family's jars. New jars are filed under the current family; the app scopes jars, orders and requests to it. Family members see only their family; owner and co-signers see all. Family switcher in the sidebar, phone header and account panel (**Add a family**), and a "What each role can do" explainer.
- [x] **One way to make jars:** the sentence-to-jars suggester and the editable tier/split/fast-lane table are replaced by one tap-to-pick grid of jar types (`JAR_PRESETS`), each with a fixed tier and a plain line ("Family can use it", "Only you can release it", "Fast with 2 co-signers"); the split is set per send. After making jars, the app re-reads the vault and files every new jar under the current family, so a confirmation lost to a busy RPC node doesn't leave a jar unfiled. The default split is saved per family.
- [x] **Date picker like RateSniper:** "Wait up to (hours)" became **Wait until**, a date-and-time picker with **Tomorrow / In 3 days / In a week / In a month** chips, checked for 5 minutes to 90 days ahead.
- [x] **Passkey relayer CORS fix:** SDF's relayer proxy refuses browser calls from `rate-jar.vercel.app`, so passkey wallet deploys failed after the prompt. The kit now posts to RateJar's same-origin `POST /api/relayer` (`server/src/relayer.ts`), which forwards only `{xdr}` or `{func, auth}` unchanged to `PASSKEY_RELAYER_URL` (default the SDF proxy), with a 64 KB cap and 30 requests per 10 minutes per client.
- [x] **Peso jars, rate locked at settlement:** `trigger_order` now swaps the escrowed USDC for TPHP (test peso token) with the FX partner at the oracle-validated effective rate (`transfer_from` on the partner's allowance, USDC to the partner, same transaction); jars, deposits, claims, overrides and the Emergency cap (₱2,000/30 days) are in pesos; `Order.peso_amount` and the `OrderSettled` event record what the family got. Partner shortfall fails closed (`PartnerLiquidityUnavailable` #33, refund at deadline). Deploy script issues TPHP, funds the partner (keeper) and sets allowances; the server renews allowances and tops up the float. 43 contract tests pass; live on Testnet: $10 → ₱635.07 into two jars, family claimed ₱200 TPHP.
- [x] **Send money on Family Jars, Send now or wait:** the send form moved from Overview (which now links to it) to Family Jars, with a *Send now* option (an order 0.3% under today's rate, 1-hour deadline, triggered at once by the keeper) beside *Wait for a good rate*. The per-jar Deposit box is gone; jars show Claim for whoever they pay out to.
- [x] **Transaction screen + 3D claim:** `<TxOverlay />` shows every vault call step by step (get ready, sign or passkey prompt, send to Stellar, done with an explorer link); a claim ends with `ClaimBurst3D` (lazy three.js: the jar turns, the lid flips, coins burst out; still frame for reduced motion, 2D jar without WebGL).
- [x] **Passkey sign-in signature (`contextRuleIds`):** smart-account-kit 0.11's `signAuthEntry` requires the caller to name the wallet's context rule for each invocation (it is part of the signed digest). `signEntryWithPasskey` now resolves them with the kit's own resolver (the one `signAndSubmit` uses by default), and reconnects the saved wallet (or asks for the passkey) when logging in from a fresh page.
- [x] **Several accounts in one browser:** the account panel lists every account saved on the device with **Switch** (instant while its session is valid) and **Add another account**. The active account is per tab (`sessionStorage`, last used in `localStorage` for new tabs), so the sender and a family member can be open side by side; logging out affects only that tab. The top-bar name chip became a small account icon.
- [x] **Add money instead of a faucet button:** the "Get 100 TUSDC" button and onboarding step are gone. **Add money** (send form and account panel) offers $50–$500; "Bank, card or e-wallet" is shown but disabled (needs a SEP-24 anchor on Mainnet), and the working "Testnet top-up" is badged "Simulated on Testnet".
- [x] **Always a way out:** the top bar has a visible **Log out** button when signed in and **Exit demo** (or **Back to my family**) in the demo family, on desktop and phones. The demo's separate "Passkey wallet" chip was removed (`WalletChip.tsx`); passkeys belong to real accounts, made from **Log in**.
- [x] Server and web type-check; `npm run build` passes; created a second family, invited, and joined as a new account in the browser.

### [x] PHASE 11 — Contract hardening and MVP polish

- [x] **Post-quantum lock bypass closed:** `create_jar` now needs the guardian while the lock is on. Before, a stolen owner key could add a jar paying the thief and move money into it with an override. `pq_guardian` authorizes `create_jar` too; regression test added.
- [x] **No stranded money:** plain transfers to the vault are tracked as unassigned (`unassigned_pesos`, `unassigned_usdc`) and recovered with `assign_pesos` / `recover_usdc`; a running `Escrowed` total keeps pending orders out of reach. New error `NothingUnassigned (#34)`.
- [x] **Storage lifetime:** the vault instance now lives 120 days like its entries (it was 30, shorter than the 90-day order horizon). The shared WASM entry keeps 30 days: a first deploy that extended it to 120 was charged 400 XLM in rent.
- [x] **Setup checks:** the constructor refuses one token for both sides or a partner that is the owner or the vault; a jar can't pay the vault itself.
- [x] **Solvency test:** six seeded runs of 80 random operations each; after every one the vault must hold exactly the jars' pesos plus the pending orders' USDC.
- [x] **Cash-out for everyone:** now a sponsored vault-style call (`cash_out`), so it works for quick accounts, passkey wallets and the demo family member; history comes from the server.
- [x] **Freeze button and banner** for the sender (own household only); **Money without a jar** card.
- [x] **Server:** attaching a tx hash to a household receipt needs a signed-in member; the keeper log is capped; `vaultCalls.test.ts` added.
- [x] `oracle_guard` reviewed and left unchanged, so existing families keep working.
- [x] **Clearer errors:** the decoder now reads the RPC's separate diagnostic events, so low-numbered errors name the right contract (`Frozen (#2)` instead of "Frozen or OperationNotSupported"); a sleeping server says it is waking up.
- [x] **Phone layout:** card headers wrap, so Family Jars no longer runs wider than the screen.
- [x] Verified 2026-12-22 on Testnet: vault `CBZYHJ5C…` deployed, Judge Playground 6/6; demo claim, cash-out, stray transfer and `assign_pesos`; a new household with the lock on added a jar with both signatures and sent $10 (₱636.21); freeze, refused claim, unfreeze and cash-out on an older household. 76 contract tests and 13 server tests pass.
