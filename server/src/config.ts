// Typed access to server environment variables.
// Phase 3 adds the Express app, keeper, FX relay and blob storage on top of this.

function optional(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

export const config = {
  port: Number(optional("PORT", "8787")),
  rpcUrl: optional("STELLAR_RPC_URL", "https://soroban-testnet.stellar.org"),
  networkPassphrase: optional("STELLAR_NETWORK_PASSPHRASE", "Test SDF Network ; September 2015"),
  enableDemoControls: optional("ENABLE_DEMO_CONTROLS", "false") === "true",
  databasePath: optional("DATABASE_PATH", "server/data/ratejar.db"),
  blobDir: optional("BLOB_DIR", "server/storage-blobs"),
} as const;
