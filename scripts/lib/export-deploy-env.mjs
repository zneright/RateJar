// Writes .env.deploy (gitignored via .env.*) with the Testnet signing keys a
// hosted RateJar needs, read from the local Stellar CLI keystore. Paste the
// file into your host's secret settings, then delete it. Prints names only.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const keys = {
  KEEPER_SECRET_KEY: "ratejar-keeper",
  RELAY_A_SECRET_KEY: "ratejar-relay-a",
  RELAY_B_SECRET_KEY: "ratejar-relay-b",
  ATTESTATION_SECRET_KEY: "ratejar-keeper",
  TEST_ISSUER_SECRET_KEY: "ratejar-test-issuer",
  OWNER_SECRET_KEY: "ratejar-deployer",
  FAMILY_SECRET_KEY: "ratejar-family",
  COSIGNER_A_SECRET_KEY: "ratejar-cosigner-a",
  COSIGNER_B_SECRET_KEY: "ratejar-cosigner-b",
};

const lines = [
  "# Testnet-only secrets for a hosted RateJar. Never commit this file. Delete it after pasting.",
  "ENABLE_DEMO_CONTROLS=true",
  "ENABLE_KEEPER=true",
];
for (const [name, identity] of Object.entries(keys)) {
  try {
    const secret = execFileSync("stellar", ["keys", "secret", identity], { encoding: "utf8" }).trim();
    if (!/^S[A-Z2-7]{55}$/.test(secret)) throw new Error("not a secret key");
    lines.push(`${name}=${secret}`);
    console.log(`  ${name}  <- ${identity}`);
  } catch {
    console.log(`  ${name}  skipped: no Stellar CLI identity "${identity}"`);
  }
}
writeFileSync(".env.deploy", lines.join("\n") + "\n", { mode: 0o600 });
console.log("\nWrote .env.deploy (gitignored). Paste it into your host's environment settings, then delete it.");
