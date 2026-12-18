# AGENTS.md — RateJar

Guidance for any coding agent working in this repository. `PLAN.md` holds the full spec and phase checklist; this file is the short version.

## Layout

| Path | What lives there |
|---|---|
| `contracts/` | Cargo workspace (`soroban-sdk = "=30.0.0"`, target `wasm32v1-none`) |
| `contracts/oracle_guard/` | Fail-closed USD/PHP price guard (SEP-40 + Ed25519 signed relay) |
| `contracts/rate_jar_vault/` | Padala vault: jars (CAP-84 `W...` slots), orders, receipts, overrides |
| `server/` | Express + TypeScript + `better-sqlite3`, FX relay, keeper, encrypted blob store |
| `web/` | React 19 + Vite 8 + Tailwind v4 frontend |
| `scripts/` | Deploy and smoke-test scripts |
| `bindings/` | Generated TypeScript contract bindings (gitignored, regenerated on deploy) |
| `PREFLIGHT.md` | Verified Testnet contract IDs and oracle findings |

## Commands

```bash
npm install                 # JS workspaces
npm run check               # type-check server and web
npm run test:contracts      # cargo test for both contracts
npm run build:contracts     # stellar contract build (needs stellar-cli 30.0.1)
```

## Rules

- Work one phase at a time and stop for review; never `git commit` or `git push`.
- Never write secrets (`S...` keys, `.env`, databases, `server/storage-blobs/`) into tracked files.
- Confirm Protocol 30 APIs against the Stellar docs before using them.
- Contracts fail closed: typed `#[contracterror]`s, checked math, `require_auth`, TTL extension.
- Zero PII on-chain; only hashes, enums, jar ids and amounts.
- Anything simulated on Testnet is labeled in the UI and disclosed in the README.
