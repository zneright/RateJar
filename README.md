# RateJar

[![ci](https://github.com/zneright/RateJar/actions/workflows/ci.yml/badge.svg)](https://github.com/zneright/RateJar/actions/workflows/ci.yml)

> **RateJar lets an overseas Filipino worker lock dollars at the peso rate they want; when a fail-closed, two-source oracle confirms that rate on-chain, the dollars become pesos in the same transaction and land in named jars that each family member can cash out.**

**A target-rate *padala* (remittance) vault on Stellar Protocol 30 Testnet.**

**What's new for Stellar, in one line:** a conditional USD→PHP swap that only an on-chain, fail-closed oracle guard can release, paid straight into per-person CAP-84 jar addresses.

An overseas Filipino worker locks USDC and picks the peso rate they want. When a fail-closed, multi-source USD/PHP oracle guard confirms that rate, anyone can trigger the order. In that same transaction the dollars are swapped for pesos at the checked rate, so **the rate is locked**: the family's budget jars (Groceries, Tuition, Utilities, Emergency), each with its own CAP-84 `W...` address, hold pesos, and a claim next week pays the same pesos even if the peso moves. Family members get encrypted receipts and one-time override requests, and every transfer carries a Travel-Rule attestation hash. No personal data ever goes on-chain.

Every person has their own account. The OFW sender, each family member and each co-signer log in on their own phone (passkey wallet or a one-tap Testnet account) and sign their own actions. Each OFW household gets its **own vault contract**, deployed when they sign up, and can turn on a **CAP-87 post-quantum lock**: an ML-DSA-65 key that must also sign before anyone adds a jar or changes who one pays out to.

Built for **Stellar Hacks: Full Orbit** (Protocol 30 "Bell"). Everything runs on **Testnet with test tokens only**.

---

## Live on Testnet

| Contract | ID |
|---|---|
| `rate_jar_vault` (peso jars) | [`CBZYHJ5CGWLY55DVBGENAABT56MIUPA3FXCLMUYXQYUWYLOQ3LXGRKXU`](https://stellar.expert/explorer/testnet/contract/CBZYHJ5CGWLY55DVBGENAABT56MIUPA3FXCLMUYXQYUWYLOQ3LXGRKXU) |
| `oracle_guard` | [`CADGF5ZOJKNOW7J56V7WREHPJZATVUXA37S3STPZOFSLVBTCYOHZYZSS`](https://stellar.expert/explorer/testnet/contract/CADGF5ZOJKNOW7J56V7WREHPJZATVUXA37S3STPZOFSLVBTCYOHZYZSS) |
| TUSDC test token (SAC, clearly labeled test asset) | [`CCZMHHEBP62Q22M74VAXW7OPLPOAMKM7W4FI3ADEXASPCWIHP4TODVP3`](https://stellar.expert/explorer/testnet/contract/CCZMHHEBP62Q22M74VAXW7OPLPOAMKM7W4FI3ADEXASPCWIHP4TODVP3) |
| TPHP test peso token (SAC, what jars hold) | [`CADRUDTNYSAJKX62OPM55WWEQSYPDJ5OAYTB2V6AJOHFMFNXZ262B3UL`](https://stellar.expert/explorer/testnet/contract/CADRUDTNYSAJKX62OPM55WWEQSYPDJ5OAYTB2V6AJOHFMFNXZ262B3UL) |
| `rate_jar_vault` WASM for new households (peso jars + post-quantum lock) | `855ee55a05e6dd9383f16ad53ec64f7b2ab875c35ea458a91c5e6ee64c89f4cf`, [upload tx](https://stellar.expert/explorer/testnet/tx/ed44a70d63d11f19156176c1981b42209da7e979c8659e9db4d4ee3e3911c8d3) |
| `pq_guardian` WASM (CAP-87, ML-DSA-65) | `803b33198ab3e1a8b87b66990eb34e35cda4a409d479f247b3907836611663a7`, [upload tx](https://stellar.expert/explorer/testnet/tx/5a53bb825f3b21fc22221dcb4181e7ea0c193cf9e6a5cc0ae802ba89d73765da) |
| Reflector Testnet Fiat (registered source) | [`CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) |

All public addresses and WASM hashes are in [`deployments/testnet.json`](deployments/testnet.json).

**Transactions from the Judge Playground run (2026-12-20):**

| What happened | Transaction |
|---|---|
| Target ₱64.55 hit → order settled and split into 4 `W...` jars | [`953ebfec…`](https://stellar.expert/explorer/testnet/tx/953ebfecf846680aaaa5580d29fd64ffcf35cfa8155b24c3e645e1f7cd6f4c2e) |
| ₱95 glitch blocked by the guard → test order cancelled, 100% refunded | [`ebff4cce…`](https://stellar.expert/explorer/testnet/tx/ebff4cce53bf78dd779ebfc039e181fea66932b4cb4eb454466eef13c2d9e254) |
| Deadline passed → `Refund` fallback | [`d432e4f3…`](https://stellar.expert/explorer/testnet/tx/d432e4f36985765cdb75580d200ceb60e59483e0040bac6143e7ecb10c9b6af9) |
| Deadline passed → `SendAtCurrent` fallback settled at the day's rate | [`afa79f46…`](https://stellar.expert/explorer/testnet/tx/afa79f4615a08cf0329a95818933001e40ad4c59839ba9289711a546bee8f072) |
| Over-limit Emergency request declined after `FastLaneCapExceeded` | [`834b6e91…`](https://stellar.expert/explorer/testnet/tx/834b6e9142db231e710738f418807f53fed6e0a85dac61dbc24956f806e631d8) |
| Encrypted bill fingerprint recorded on-chain | [`789d02b3…`](https://stellar.expert/explorer/testnet/tx/789d02b39002f9c263ea954bc67d641c24283fdd0e7d402e6373c99dabf73a5a) |
| ₱1,500 family override approved once | [`e2cb3b2b…`](https://stellar.expert/explorer/testnet/tx/e2cb3b2b71a181b3b4b1b5d0c60582b639a15556e6b5c7512a92573d24ce5c43) |

**Post-quantum lock run (2026-12-21), household vault [`CBWBNYM5…`](https://stellar.expert/explorer/testnet/contract/CBWBNYM5MJRT2NQDQG36DXNPL3NZ6RTQPTSJBDLV5V42DWS36VOPNK76):**

| What happened | Transaction |
|---|---|
| ML-DSA-65 guardian deployed for the owner's browser-made key | [`2016d1f1…`](https://stellar.expert/explorer/testnet/tx/2016d1f13ad57365cfb190fb0609995a03fa4ebbbe20ed4a601fa30bf8c23071) |
| Lock turned on (owner Ed25519 + guardian ML-DSA-65 signatures) | [`cf740cc9…`](https://stellar.expert/explorer/testnet/tx/cf740cc93a2082fbcb78a31674aa34f0794e1bc1a95c1283b6de27f9851d5477) |
| Jar payout changed with both signatures; the same change signed with a wrong ML-DSA key was refused on-chain | [`db28fc50…`](https://stellar.expert/explorer/testnet/tx/db28fc50098b45e58b3b6b0515b04f9f2c41955b0abbdd106d4b840e5e532b31) |
| Lock turned off (needs the guardian too); payout changes go back to the owner alone | [`1c9d3f1d…`](https://stellar.expert/explorer/testnet/tx/1c9d3f1d6be38815e38550294a5cd91ac3aa70d5cf2f6216d08eb6bbc2cd779c) |

**Peso-jar family run (2026-12-22), household vault [`CCRQYHYG…`](https://stellar.expert/explorer/testnet/contract/CCRQYHYGYNGTBCDS5YR7JFH4LYQXJISFPP24TXAFETZI5NRGA22GA7P2)** (the one recorded in the demo video):

| What happened | Transaction |
|---|---|
| Household vault deployed for a new sender | [`eb3b65b6…`](https://stellar.expert/explorer/testnet/tx/eb3b65b6dea1d8ea590d45ed0df7f6ca2a2eb56c7cd4f093aee4338c949cbbc2) |
| Tuition, Groceries and Emergency jars made | [`5babe10a…`](https://stellar.expert/explorer/testnet/tx/5babe10ac00762ebfb699cc9885c7d497892a4a54c693247ac18779850081f02), [`11dc1b60…`](https://stellar.expert/explorer/testnet/tx/11dc1b609b525af05f32c477f20039cfb66539e8a1450a46da0dab7e3ac28e8a), [`f64e6526…`](https://stellar.expert/explorer/testnet/tx/f64e65261ee64e0e1807397a41ccec6bcc5314aa86031573c8669e09d35cdf68) |
| Tuition jar pointed at the daughter's own account | [`37286e69…`](https://stellar.expert/explorer/testnet/tx/37286e69224addc7c9452d4bc4589b51bf6099467993b3d45ad15868d3a5f7c9) |
| $100 locked with a ₱64.80 target | [`180714c5…`](https://stellar.expert/explorer/testnet/tx/180714c58591078a0a6805929464797fbbe1a319caf768b6e6ea57033fc25b77) |
| Target hit (simulated ₱64.85 relay quote) → swapped to ₱6,420.15 and split 50/35/15 into the jars | [`b7df2581…`](https://stellar.expert/explorer/testnet/tx/b7df2581cdcd35cb7fd29a3dea2c4a5d509ec8921bb80fee812af1c0d0ca1f2d) |
| Daughter claims ₱3,000 from her Tuition jar, signed with her own key | [`094225c1…`](https://stellar.expert/explorer/testnet/tx/094225c17d58a2ba90510d79d770857be42ed7a10fe12bf8169c766cd1422873) |
| Sender freezes the vault (lost-phone switch) | [`d01ad2ff…`](https://stellar.expert/explorer/testnet/tx/d01ad2ff010436d939859d3a3766f8cfa822329416be96b8fa1e9becaf9d4208) |

A blocked action has no transaction, by design: the guard refuses it during simulation, and the app shows the decoded contract error (for example `RateOutOfBounds (#110)`).

---

## Full Orbit '26 Mixtape mapping

| Track | How RateJar uses it | Status |
|---|---|---|
| **CAP-84** muxed contract addresses | One vault; each jar is a `W...` address (vault `C...` + `u64` jar id). `deposit_to_jar` takes a `MuxedAddress`, keys storage by `.address()` and routes by `.id()`. | Live |
| **CAP-88** millisecond close times | Oracle staleness (15 min), order deadlines and 48-hour override expiries are all ledger-time checks. The contracts read whole-second `ledger().timestamp()`, which is what Soroban exposes; faster closes make those checks fire sooner. | Live, second resolution |
| **Smart accounts + passkeys + OZ Relayer Channels** (`smart-account-kit` 0.11.1, OpenZeppelin stellar-accounts v0.8.0) | Create or connect a passkey (WebAuthn) smart-account wallet; a linked jar recipient can claim with the passkey, fee-sponsored through the kit's relayer proxy (which fronts OZ Relayer Channels). | Wired; see disclosures |
| **Multi-oracle SEP-40 guard** | `oracle_guard`: median of ≥2 sources, staleness, deviation, max jump, ₱40–₱90 sanity band, and a per-order effective-rate floor. Sources: two Ed25519-signed relays fed by two independent public FX APIs, plus the live Reflector adapter. | Live |
| Emergency 2-of-2 co-signing | Both registered family co-signers (`G...` keys) must authorize an Emergency fast-lane pull, capped per 30 days. | Live (enforced in the vault) |
| **CAP-87** ML-DSA-65 post-quantum signatures | `pq_guardian`: a contract account holding one ML-DSA-65 key, verified with `ml_dsa_65_verify` in `__check_auth` (context `ratejar-pq-lock/v1`). With the lock on, the vault needs the guardian's signature next to the owner's to add a jar, change a jar's payout address, lift a freeze, or swap or remove the guardian. The key is made in the browser with `@noble/post-quantum`. | Live for households created from 2026-12-21 |
| `stellar registry` publish bonus | Command below. | Optional, not run |

---

## How to run

Needs **Node 22.12+**. Git for Windows (Git Bash) is needed only for the deploy script.

```bash
git clone https://github.com/zneright/RateJar.git ratejar && cd ratejar
npm install
npm run dev
```

Open **http://localhost:5173**. `npm run dev` starts the API (`:8787`) and the web app together. On first start the server creates its SQLite database (`server/data/ratejar.db`) and the encrypted blob folder (`server/storage-blobs/`); both are gitignored.

Out of the box the app reads the **live Testnet deployment above** (balances, jars, orders, oracle rate). Signing is off, because a fresh clone has no keys.

### Accounts and households (needs the server's Testnet keys)

With the keys from `scripts/deploy-testnet.sh` in place:

1. On the landing page, tap **Create my account**: either a **Quick test account** (one tap) or a **Passkey wallet**.
2. Enter a first name, then tap **I send money home**. The server deploys your own `rate_jar_vault` (about 10 seconds), with you as owner. Tap **Add money** (in the send form or your account) for Testnet dollars to send.
3. On **Family Jars**, tap the jars this family needs (Groceries, Bills, Rent, School, Medical, Emergency, Savings, Other) and tap **Make jars**. Each type comes with its protection level; you sign each jar yourself. How much goes into each jar is chosen on every send.
4. Tap **Invite family** or **Invite co-signer**. Send the link with **Open my email app** (a prefilled `mailto:` in your own mail app; RateJar sends no email and keeps no address), the phone share sheet, copy, or QR. The receiver opens it, makes their own account, types a first name and taps **Join**.
5. As the OFW, pick each jar's **Pays out to** person, and **Save co-signers** once two have joined. The family member can now claim from their jar and ask to move money. The two co-signers approve emergency moves 2-of-2, each from their own device.

**Sending money** lives on **Family Jars** (Overview links there). Pick **Send now** or **Wait for a good rate**. Both lock the money in a vault order that splits into the family's jars. *Send now* sets the target 0.3% under today's median relay rate with a 1-hour deadline (refund if it can't settle), and the server's keeper triggers it at once through the same fail-closed oracle guard, so it lands in about a minute. *Wait for a good rate* keeps your own target and date. Every vault transaction shows a step-by-step screen (get ready → sign → send → done), and claiming from a jar ends with a short 3D animation of the jar opening.

One account can support up to four families (for example parents in one province and a sibling's household in another), all in the same vault. A family is a named group of that vault's jars with its own members and invites; the families share the vault's 8 jars. Use the family switcher in the sidebar (or the account panel) and **Add a family**: no new account and no new deploy. A padala's split only names the chosen family's jars, so money never lands in another family's jar.

**Explore the demo family** opens the shared demo vault with the role switcher and Demo Testnet Keys, as before; the Judge Playground always uses it.

### Post-quantum lock (CAP-87)

As the OFW in your own household, open **Family Jars → Post-quantum lock → Turn on lock**. Your browser makes an ML-DSA-65 key, the server deploys a `pq_guardian` contract for its public key, and you sign `set_pq_guardian` with both keys. From then on, **Pays out to** changes are signed by your usual key and the ML-DSA-65 key together. A guardian can only authorize those lock-protected calls on its own vault, nothing else.

### Run the Judge Playground on your own deployment

The proofs sign real Testnet transactions, so they need keys. The deploy script creates and Friendbot-funds its own Testnet identities in your Stellar CLI keystore (never in a file), deploys fresh contracts, and writes their public IDs to `deployments/testnet.json`.

Also needs **stellar-cli 30.0.1** and Rust with the `wasm32v1-none` target.

```bash
TOKEN_MODE=test npm run deploy:testnet -- --fresh     # PowerShell: $env:TOKEN_MODE="test"; npm run deploy:testnet -- --fresh
cp .env.example .env                                   # then set ENABLE_DEMO_CONTROLS=true
npm run dev
```

Click **Judge Playground** (top bar), then **Run all 6** (about 2–3 minutes).

### The six proofs

| # | Proof | Passes when |
|---|---|---|
| 1 | **Target rate hit (₱64.55) → auto-split** | Order settles, each `W...` jar gets its share, the Travel-Rule SHA-256 is shown |
| 2 | **Glitch spike (₱95.00) → blocked** | The guard refuses (`RateOutOfBounds #110`); the test order is refunded |
| 3 | **Deadline fallback** (`Refund` or `Send anyway`) | After a 20-second deadline the order refunds, or settles at the day's rate |
| 4 | **Over-limit pull → blocked** | A 2-of-2 approval above the Emergency limit is refused (`FastLaneCapExceeded #27`) |
| 5 | **Receipt tamper detection** | One flipped byte shows `Hash Mismatch — Altered File`; Restore brings back `Verified On-Chain` |
| 6 | **One-time family override (₱1,500)** | Moves exactly once; tiers, limits, payout addresses and order splits are unchanged; a second approval is refused |

Every step shows its Stellar Expert link or its decoded contract error. Simulated steps carry a **Simulated** badge.

### Other commands

| Command | What it does |
|---|---|
| `npm run test:contracts` | 76 `cargo test` cases for the three contracts, including a randomized solvency test (also run by CI on every push) |
| `npm test` | 13 server tests for the RPC error decoder and the vault-call builder |
| `npm run build` | Type-checks and builds server and web |
| `npm run smoke` | 9-step live end-to-end Testnet flow from the terminal |
| `npm run deploy:env` | Writes the Testnet keys a hosted server needs into the gitignored `.env.deploy` (see [`DEPLOY.md`](DEPLOY.md)) |

---

## How it works

```
OFW sender ──create_order──▶ rate_jar_vault ──peek_validated_rate──▶ oracle_guard
                                  │                                   ▲   ▲   ▲
     anyone / keeper ──trigger_order                       relay A ───┘   │   └── Reflector
                                  │                        (signed)   relay B (signed)
                                  ▼
             W…jar 1   W…jar 2   W…jar 3   W…jar 4   (one vault, CAP-84 muxed slots)
                │
     family claims / overrides (Locked · Everyday · Emergency 2-of-2)
```

| Path | Contents |
|---|---|
| `contracts/oracle_guard` | Fail-closed USD/PHP guard (SEP-40 + Ed25519 signed relay quotes) |
| `contracts/rate_jar_vault` | Jars, orders, receipts, overrides, attestation hashes, optional post-quantum guardian |
| `contracts/pq_guardian` | CAP-87 ML-DSA-65 contract account that co-signs lock-protected vault calls |
| `server/` | Express + TypeScript + SQLite: sessions, households and invites, fee-sponsored user-signed transactions, FX relays, keeper, RPC error decoder, encrypted blob store, merchant links |
| `web/` | React 19 + Vite 8 + Tailwind v4: landing page (`/`), the app under `/app` (Overview, Family Jars, Receipts, Overrides), sign-in, onboarding, invite page, merchant upload, Judge Playground; light and dark themes |
| `scripts/` | Testnet deploy and smoke test |
| `Dockerfile`, `render.yaml`, [`DEPLOY.md`](DEPLOY.md) | One-service hosting: API, keeper and built web app on one HTTPS origin |

**Who signs what.** In your own household, the server builds each vault call with its own key as the transaction source, so it pays the fee. You sign only your Soroban authorization entry in the browser: a quick account with `authorizeEntry`, a passkey wallet with the passkey kit. The server can refuse to submit, but it can't sign for you. It also refuses to queue an action the caller can't sign themselves, except a 2-of-2 co-signer approval, where the second co-signer adds their signature later from their own account.

**What goes on-chain:** amounts, jar ids, enums (tier, category, uploader role), timestamps, and SHA-256 hashes (receipts, notes, bills, attestations). Never names, phone numbers, messages or files. Receipts and notes are encrypted in the browser (AES-256-GCM, per-jar keys) before upload.

**Design system.** Colours come from the logo: the jar's deep emerald tints the neutrals and the amber lid marks the target rate; red only means blocked or tampered. Light and dark themes are both first-class (the theme is set before first paint, saved per browser, and follows the system until you choose). Type is IBM Plex throughout: Plex Sans with tabular figures for text and numbers, Plex Mono for addresses and hashes. Tokens live in `web/src/index.css`. The landing hero's jars are a three.js scene that loads only on that page, pauses off screen, stays still under reduced motion and falls back to flat jars without WebGL.

---

## Hosting

RateJar runs entirely on free tiers: the web app on **Vercel** (`vercel.json` forwards `/api` to the API), the API, keeper and price relays on **Render's free plan** (`render.yaml`), SQLite snapshots and encrypted receipts in a private **Supabase Storage** bucket, and a **GitHub Actions** ping that keeps the free API awake. [`DEPLOY.md`](DEPLOY.md) has the step-by-step. A `Dockerfile` is also included for hosts with a persistent disk.

**Passkey check on a phone** (after hosting, since passkeys need HTTPS):

1. Open the hosted URL on the phone. Tap **Create my account → Passkey wallet → Create**, then confirm with Face ID, a fingerprint or the screen lock.
2. Finish onboarding as **I send money home**, create a jar, and deposit. Each step asks for the passkey again.
3. Log out, then **Log in → Passkey wallet**. The same family should come back.

---

## Business model

- **Spread share:** RateJar shows the partner's cash-out spread up front (the `partner_spread_bps` the order commits to) and earns a small share from the cash-out partner on settled volume, never a hidden FX markup.
- **Family plan:** a monthly fee for extra jars, more co-signers and merchant receipt links.
- **Merchant receipts:** schools, utilities and pharmacies get single-use upload links, which a billing partner can pay for as a verified-invoice channel.

Target users: OFW families who already budget remittances informally, and who lose money to sending on a bad-rate day.

---

## Optional: publish to the Stellar registry

Not run for this submission. With [`stellar-registry-cli`](https://github.com/stellar-registry/cli) installed, the contracts can be published to the `unverified/` channel (the root registry needs governance):

```bash
stellar registry publish --wasm contracts/target/wasm32v1-none/release/rate_jar_vault.wasm \
  --wasm-name unverified/rate-jar-vault --author ratejar-deployer --binver 0.1.0 --network testnet
```

Registry build verification (SEP-58) is still a work in progress, so a published WASM is not yet a verified build.

---

## Honest disclosures

- **Testnet only, test tokens only.** The live deployment uses **TUSDC**, a test asset issued by the deploy script and labeled as such. `TOKEN_MODE=circle` switches to Circle Testnet USDC. Nothing here moves real money.
- **Members see only their own jars, in the app.** Each jar goes to one person. A family member's screens show only the jars that pay out to them, and their share of each padala; the OFW sender and co-signers see the whole family. This is a privacy choice in the app, not secrecy: jar balances live in a public contract on Stellar, so someone who looks up the vault on an explorer can still read them (no names or personal data are on-chain, only jar numbers, amounts and addresses).
- **Peso jars and the FX partner are simulated.** Jars hold **TPHP**, a test peso token from the same test issuer (there is no PHP stablecoin on Stellar Testnet). The cash-out / FX partner that pays the pesos at settlement is the server's keeper account: it holds a TPHP float (topped up from the test issuer) and grants each vault an allowance, renewed weekly. The swap itself is real and on-chain: `trigger_order` pulls `amount × effective rate` TPHP from the partner (`transfer_from`) and pays it the USDC in the same transaction, at the oracle-validated rate; if the partner can't pay, the order stays pending (`PartnerLiquidityUnavailable`, #33) and refunds at its deadline. A real deployment would use a licensed partner's peso liquidity (and a regulated PHP stablecoin or an anchor payout). Vaults deployed before peso jars still hold USDC and are shown as such.
- **Oracle sources.** Reflector Testnet does not publish PHP yet, so the USD/PHP median comes from **two Ed25519-signed relays run by this project's server**, fed by two independent public FX APIs (frankfurter.app / ECB reference rates, and open.er-api.com). Reflector stays registered and counts automatically if it adds PHP. A production version needs independently operated relays.
- **Money sent without a jar.** A contract can't see the mux id of a token transfer it didn't run, so a plain wallet transfer to the vault or a `W...` jar address is not credited to a jar. It isn't lost either: the sender sees it under **Money without a jar** and files pesos with `assign_pesos` or takes USDC back with `recover_usdc`. Neither can reach jar balances or escrowed orders. Vaults deployed before 2026-12-22 don't have these calls.
- **Freeze.** The sender can freeze their own vault (Family Jars, Advanced security). The shared demo family has no freeze button, because any visitor could lock it for everyone.
- **Cash-out to GCash, Maya or bank is simulated.** After a family member claims, the pesos sit in their own wallet. **Cash out** sends that TPHP to the cash-out partner (the same keeper account) as a real Stellar payment, the way a SEP-24 withdrawal pays an anchor. The partner's payout to GCash/Maya/bank is not real: the app shows a `SIM-…` reference badged "Payout simulated on Testnet", and asks for no phone or account number. It works with quick accounts, passkey wallets (fee sponsored, one signature) and the demo family member. A live version would hand off to a licensed PHP anchor (SEP-24 / SEP-31).
- **Simulated triggers.** The ₱95 glitch, the forced ₱64.55 target price, the paused (stale) feed and the one-byte receipt tamper are demo controls. They only work with `ENABLE_DEMO_CONTROLS=true` and are badged **Simulated** in the UI. The bills and invoices the proofs upload are generated test documents.
- **Demo Testnet Keys.** In the shared demo family only, the server signs as the OFW sender, family member and co-signers using Testnet identities from the local Stellar CLI keystore. In your own household, every action is signed by your own account.
- **Accounts.** A **Quick test account** is an Ed25519 key generated in the browser and stored in that browser's `localStorage`. It's convenient for judging, not safe for real money, and it's gone if browser storage is cleared. It is badged "Testnet only". Sign-in is a signed challenge; the session is a 24-hour token, and only its SHA-256 is stored. First names, households, members and invites are kept in the server's SQLite database, never on-chain.
- **Fees.** Fees in your own household are paid by the RateJar server's Testnet key, which also deploys each household's vault and creates new Testnet accounts with Friendbot so their signatures are valid. It is not OpenZeppelin Relayer Channels; the passkey kit's own submissions still use its relayer proxy. **Add money** is a simulated cash-in, badged "Simulated on Testnet": it mints $1 to $500 of test TUSDC from the test issuer, at most once every 2 minutes per account. A real deployment would cash in through a licensed partner (a SEP-24 anchor); that option is shown but disabled.
- **Families.** Which jars belong to which family, and which members belong to which family, is kept in RateJar's server database, not on-chain: the vault itself has one owner, one set of jars and one pair of Emergency co-signers. So co-signers cover all of the owner's families, and the family boundary is enforced by the app and by each order's split, not by the contract.
- **Passkey relayer.** Passkey-wallet transactions go from the browser to RateJar's own `/api/relayer`, which forwards the same request to SDF's smart-account relayer proxy (OpenZeppelin Relayer Channels pays the fee). The proxy only accepts browser calls from origins it allows, so this pass-through is what makes passkeys work on the hosted app. RateJar adds no signature and can't change what the passkey signed.
- **Several people, one browser.** Accounts are saved per browser and the active one is chosen per tab, so you can test as the sender in one tab and a family member in another.
- **Smart accounts.** `smart-account-kit` 0.11.1 and the OpenZeppelin stellar-accounts contracts are **unaudited**. Per advisory **GHSA-jpg9-m7w4-c7wc**, RateJar never registers a `C...` contract address as a Delegated signer. Passkey sign-in and passkey-signed household actions (`signAuthEntry`) are implemented but were **not exercised with WebAuthn hardware** in this build; the quick-account path was tested live end to end. The Emergency 2-of-2 rule is enforced by the vault itself, not by the OZ threshold policy, and **no spending-limit policy is installed**, so `SpendingLimitExceeded (#3221)` is not demonstrated; proof 4 shows the vault's own Emergency limit instead.
- **Travel Rule.** The attestation is a stub: a signed off-chain record (purpose `FAMILY_SUPPORT`, partner id, hashed parties) whose SHA-256 is stored with the order. It is designed with BSP **Circular No. 1108**, **M-2023-042** and **Circular No. 1206**, and Coins.ph's Nov 19, 2026 self-custody cutoff, in mind. It is not a licensed VASP integration.
- **Data privacy.** No PII on-chain, in line with the Philippine Data Privacy Act (**R.A. 10173**) and **NPC AO 2020-032**. Delete is a crypto-shred: the server deletes the ciphertext and the browser drops the jar key, while the on-chain hash stays as a meaningless fingerprint.
- **Receipts.** Revisions are append-only (`replaces_hash`), in the spirit of BIR **RMC No. 98-2026** on e-invoices. Merchant invoices in the demo are simulated.
- **US remittance excise.** The US 1% remittance excise tax (**IRC §4475**) applies to remittances paid in cash, money orders, cashier's checks and similar instruments; transfers funded from a bank account or a US-issued card are outside it. RateJar is a Testnet prototype and not tax advice.
- **Post-quantum lock.** Only the guardian's authorization is post-quantum. The transaction envelope, the fee payer and the owner's own account still sign with Ed25519, because Protocol 30 doesn't change network-level signatures. The ML-DSA-65 seed is kept in the owner's browser `localStorage`, like a quick account, and is lost if storage is cleared. Turning the lock off needs that key too, so losing it freezes payout changes for that household. Vaults aren't upgradable: the shared demo vault and households created before 2026-12-21 can't turn the lock on (the app says so). `pq_guardian` follows the Stellar docs' ML-DSA account example and is unaudited.
- **Hosting.** On free tiers the API sleeps when idle (a GitHub Actions ping keeps it awake, so the first request after a gap can be slow), and the SQLite database is kept as snapshots in Supabase Storage every 30 seconds, so a hard crash can lose the last few seconds of writes. Snapshots hold the same non-personal metadata as the database; the bucket is private.
- **Not audited.** The contracts have unit and integration tests, not a security audit.

---

## License

[MIT](LICENSE)
