// Typed server configuration.
//
// Values come from the repository's .env (never committed). Contract IDs fall
// back to deployments/testnet.json, which scripts/deploy-testnet.sh writes and
// which holds only public data.

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

dotenv.config({ path: resolve(repoRoot, ".env"), quiet: true });

interface DeploymentState {
  token?: string;
  token_asset?: string;
  peso_token?: string;
  peso_asset?: string;
  fx_partner?: string;
  rate_jar_vault_wasm?: string;
  household_vault_wasm?: string;
  pq_guardian_wasm?: string;
  token_mode?: string;
  oracle_guard?: string;
  rate_jar_vault?: string;
  owner?: string;
  keeper?: string;
  family?: string;
  cosigner_a?: string;
  cosigner_b?: string;
}

function loadDeployment(): DeploymentState {
  const file = resolve(repoRoot, "deployments/testnet.json");
  if (!existsSync(file)) return {};
  return JSON.parse(readFileSync(file, "utf8")) as DeploymentState;
}

const deployment = loadDeployment();

function env(name: string, fallback = ""): string {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

function resolvePath(path: string): string {
  return resolve(repoRoot, path);
}

export const config = {
  port: Number(env("PORT", "8787")),
  rpcUrl: env("STELLAR_RPC_URL", "https://soroban-testnet.stellar.org"),
  networkPassphrase: env("STELLAR_NETWORK_PASSPHRASE", "Test SDF Network ; September 2015"),
  explorerBase: "https://stellar.expert/explorer/testnet",
  /** Where /api/relayer forwards passkey-wallet transactions (SDF's proxy to OZ Relayer Channels). */
  relayerUpstream: env("PASSKEY_RELAYER_URL", "https://smart-account-relayer-proxy.sdf-ecosystem.workers.dev"),

  contracts: {
    oracleGuard: env("ORACLE_GUARD_CONTRACT_ID", deployment.oracle_guard ?? ""),
    vault: env("RATE_JAR_VAULT_CONTRACT_ID", deployment.rate_jar_vault ?? ""),
    token: env("USDC_SAC_CONTRACT_ID", deployment.token ?? ""),
    /** TPHP test peso token: what jars hold once an order settles. */
    pesoToken: env("PESO_SAC_CONTRACT_ID", deployment.peso_token ?? ""),
  },
  /** "CODE:ISSUER" of the peso token (a G... account must trust it to claim). */
  pesoAsset: deployment.peso_asset ?? "",
  /** Simulated FX partner (the keeper account) that pays pesos at settlement. */
  fxPartner: deployment.fx_partner ?? "",
  tokenMode: deployment.token_mode ?? "circle",
  /** "CODE:ISSUER" of the token (TUSDC in test mode). */
  tokenAsset: deployment.token_asset ?? "",
  /**
   * Uploaded rate_jar_vault WASM; each household vault is deployed from it.
   * Vaults are not upgradable, so households made before the CAP-87 lock keep
   * the WASM they were deployed with (the demo vault included).
   */
  vaultWasmHash: env("RATE_JAR_VAULT_WASM_HASH", deployment.household_vault_wasm ?? deployment.rate_jar_vault_wasm ?? ""),
  /** Uploaded pq_guardian WASM (CAP-87 ML-DSA-65 lock), deployed per household on request. */
  guardianWasmHash: env("RATE_JAR_GUARDIAN_WASM_HASH", deployment.pq_guardian_wasm ?? ""),

  /** Signing keys: an env secret wins, else the named Stellar CLI identity. */
  identities: {
    keeper: { envVar: "KEEPER_SECRET_KEY", cliName: "ratejar-keeper" },
    relayA: { envVar: "RELAY_A_SECRET_KEY", cliName: "ratejar-relay-a" },
    relayB: { envVar: "RELAY_B_SECRET_KEY", cliName: "ratejar-relay-b" },
    attestation: { envVar: "ATTESTATION_SECRET_KEY", cliName: "ratejar-keeper" },
    // Demo role keys (Testnet only), used by /api/demo/act when demo controls are on.
    owner: { envVar: "OWNER_SECRET_KEY", cliName: "ratejar-deployer" },
    family: { envVar: "FAMILY_SECRET_KEY", cliName: "ratejar-family" },
    cosignerA: { envVar: "COSIGNER_A_SECRET_KEY", cliName: "ratejar-cosigner-a" },
    cosignerB: { envVar: "COSIGNER_B_SECRET_KEY", cliName: "ratejar-cosigner-b" },
    // Issues the TUSDC test asset (TOKEN_MODE=test); mints faucet amounts.
    testIssuer: { envVar: "TEST_ISSUER_SECRET_KEY", cliName: "ratejar-test-issuer" },
  },

  relayIntervalMs: Number(env("RELAY_INTERVAL_MS", "60000")),
  keeperIntervalMs: Number(env("KEEPER_INTERVAL_MS", "30000")),
  enableKeeper: env("ENABLE_KEEPER", "true") === "true",
  enableDemoControls: env("ENABLE_DEMO_CONTROLS", "false") === "true",
  adminApiToken: env("ADMIN_API_TOKEN"),

  databasePath: resolvePath(env("DATABASE_PATH", "server/data/ratejar.db")),
  blobDir: resolvePath(env("BLOB_DIR", "server/storage-blobs")),
  /** Built web app (npm run build). When present, the server hosts it too: one origin, one service. */
  webDist: resolvePath(env("WEB_DIST", "web/dist")),
  maxBlobBytes: Number(env("MAX_BLOB_BYTES", String(8 * 1024 * 1024))),

  storageDriver: env("STORAGE_DRIVER", "local") as "local" | "supabase",
  supabase: {
    url: env("SUPABASE_URL"),
    serviceRoleKey: env("SUPABASE_SERVICE_ROLE_KEY"),
    bucket: env("SUPABASE_BUCKET", "ratejar-receipts"),
  },
  /** "supabase": keep SQLite snapshots in the (private) Supabase bucket, for hosts with no disk. */
  dbBackup: env("DB_BACKUP", "off") as "off" | "supabase",
  dbBackupIntervalMs: Number(env("DB_BACKUP_INTERVAL_MS", "30000")),
} as const;

export function contractsConfigured(): boolean {
  return Boolean(config.contracts.oracleGuard && config.contracts.vault);
}
