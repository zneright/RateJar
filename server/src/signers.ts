// Loads Testnet signing keys without ever writing them to disk or logs.
//
// Order of precedence: an environment variable (for hosted deployments), then
// the Stellar CLI keystore identity that scripts/deploy-testnet.sh created.

import { execFileSync } from "node:child_process";
import { Keypair } from "@stellar/stellar-sdk";

export interface IdentitySpec {
  envVar: string;
  cliName: string;
}

/** Thrown when a signing key is not configured; the API maps it to HTTP 503. */
export class MissingKeyError extends Error {}

const cache = new Map<string, Keypair>();

export function loadKeypair(spec: IdentitySpec): Keypair {
  const cached = cache.get(spec.envVar);
  if (cached) return cached;

  let secret = process.env[spec.envVar]?.trim();
  if (!secret) {
    try {
      secret = execFileSync("stellar", ["keys", "secret", spec.cliName], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      throw new MissingKeyError(
        `No signing key: set ${spec.envVar} in .env or create the CLI identity "${spec.cliName}" ` +
          `(scripts/deploy-testnet.sh does this).`,
      );
    }
  }
  const keypair = Keypair.fromSecret(secret);
  cache.set(spec.envVar, keypair);
  return keypair;
}

/** Like loadKeypair, but returns null instead of throwing. */
export function tryLoadKeypair(spec: IdentitySpec): Keypair | null {
  try {
    return loadKeypair(spec);
  } catch {
    return null;
  }
}
