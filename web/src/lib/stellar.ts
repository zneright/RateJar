// Stellar integration for the browser.
//
// Passkey wallets: smart-account-kit 0.11.1 with the stellar-accounts v0.8.0
// account build and the canonical Testnet WebAuthn verifier. Transactions are
// fee-sponsored through SDF's relayer proxy, which fronts OpenZeppelin Relayer
// Channels, so a passkey user never needs XLM. That proxy only answers browsers
// from origins it allows, so the app reaches it through RateJar's own
// /api/relayer pass-through (same origin, request forwarded unchanged).
//
// The passkey wallet is a C... smart account. In RateJar it can be linked as a
// jar's recipient and then claim from that jar with a passkey signature.

import { contract, nativeToScVal, Operation, rpc, xdr } from "@stellar/stellar-sdk";
import { IndexedDBStorage, SmartAccountKit } from "smart-account-kit";

import { TESTNET } from "./explorer";

// Canonical stellar-accounts v0.8.0 Testnet deployment (see PREFLIGHT.md).
const KIT_DEFAULTS = {
  accountWasmHash: "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  webauthnVerifier: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
};

/** Same-origin pass-through to the relayer (see server/src/relayer.ts). */
const relayerUrl = () => `${window.location.origin}/api/relayer`;

const env = import.meta.env;

let kitInstance: SmartAccountKit | null = null;

export function kit(): SmartAccountKit {
  kitInstance ??= new SmartAccountKit({
    rpcUrl: TESTNET.rpcUrl,
    networkPassphrase: TESTNET.networkPassphrase,
    accountWasmHash: env.VITE_ACCOUNT_WASM_HASH || KIT_DEFAULTS.accountWasmHash,
    webauthnVerifierAddress: env.VITE_WEBAUTHN_VERIFIER || KIT_DEFAULTS.webauthnVerifier,
    relayerUrl: env.VITE_RELAYER_URL || relayerUrl(),
    rpName: "RateJar (Testnet)",
    // Defaults to the page's own domain, so passkeys work on any HTTPS host without config.
    rpId: env.VITE_PASSKEY_RP_ID || undefined,
    storage: new IndexedDBStorage(),
  });
  return kitInstance;
}

export interface PasskeyWallet {
  contractId: string;
}

/** Restores a stored session without prompting. */
export async function restorePasskeyWallet(): Promise<PasskeyWallet | null> {
  const restored = await kit().connectWallet();
  return restored ? { contractId: restored.contractId } : null;
}

export async function createPasskeyWallet(userName: string): Promise<PasskeyWallet> {
  const result = await kit().createWallet("RateJar", userName, { autoSubmit: true });
  if (result.submitResult && !result.submitResult.success) {
    throw new Error(result.submitResult.error.message);
  }
  return { contractId: result.contractId };
}

export async function connectPasskeyWallet(): Promise<PasskeyWallet> {
  const connected = await kit().connectWallet({ prompt: true });
  if (!connected) throw new Error("No passkey wallet selected");
  return { contractId: connected.contractId };
}

export async function disconnectPasskeyWallet(): Promise<void> {
  await kit().disconnect();
}

/**
 * Claim from a jar whose recipient is the connected passkey wallet. The vault
 * calls `recipient.require_auth()`, which the smart account satisfies with the
 * passkey; the relayer pays the fee.
 */
export async function claimWithPasskey(vaultId: string, jarId: number, amount: bigint): Promise<string> {
  const server = new rpc.Server(TESTNET.rpcUrl);
  const tx = await contract.AssembledTransaction.buildWithOp(
    Operation.invokeContractFunction({
      contract: vaultId,
      function: "claim_from_jar",
      args: [nativeToScVal(jarId, { type: "u64" }), nativeToScVal(amount, { type: "i128" })],
    }),
    {
      contractId: vaultId,
      networkPassphrase: TESTNET.networkPassphrase,
      rpcUrl: TESTNET.rpcUrl,
      server,
      method: "claim_from_jar",
      parseResultXdr: (value) => value,
    },
  );
  if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) {
    throw new Error(tx.simulation.error);
  }
  const result = await kit().signAndSubmit(tx);
  if (!result.success) throw new Error(result.error.message);
  return result.hash;
}

/** The kit's own context-rule resolver; `signAndSubmit` uses it by default. */
type RuleResolver = { resolveConnectedContextRuleIds(entry: xdr.SorobanAuthorizationEntry): Promise<number[]> };

/**
 * Signs one Soroban auth entry (base64 XDR) with a passkey wallet: the sign-in
 * challenge and every vault call. Since smart-account-kit 0.11 the caller must
 * name which of the wallet's context rules authorizes each invocation (the id
 * is part of the signed digest), so we resolve them the way the kit does for
 * its own `signAndSubmit` (a rule matching the call, else the Default rule).
 */
export async function signEntryWithPasskey(entry: string, validUntilLedger: number, contractId?: string): Promise<string> {
  const k = kit();
  // Logging in from a fresh page: reconnect the stored wallet, or ask for the passkey.
  if (!k.contractId || (contractId && k.contractId !== contractId)) {
    const connected =
      (await k.connectWallet(contractId ? { contractId } : undefined)) ?? (await k.connectWallet({ prompt: true, ...(contractId ? { contractId } : {}) }));
    if (!connected) throw new Error("Pick your RateJar passkey to continue");
  }
  const parsed = xdr.SorobanAuthorizationEntry.fromXDR(entry, "base64");
  const contextRuleIds = await (k as unknown as RuleResolver).resolveConnectedContextRuleIds(parsed);
  return k.signAuthEntry(entry, { expiration: validUntilLedger, contextRuleIds });
}
