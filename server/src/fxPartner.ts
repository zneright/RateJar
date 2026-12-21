// Simulated FX / cash-out partner (Testnet).
//
// When an order settles, the vault pulls `amount x effective_rate` pesos
// (TPHP, a test peso token) from the partner through an allowance and pays
// the partner the USDC, so the family's jars hold pesos at the locked rate.
// On Testnet the partner is the server's keeper account. This module keeps
// its side ready:
//   * every vault the server knows gets an allowance, renewed weekly
//     (allowances expire; ~29 days per approval);
//   * the partner's TPHP float is topped up from the test issuer when low.
// A real deployment would plug in a licensed partner's liquidity instead.

import { Address, BASE_FEE, Keypair, nativeToScVal, Operation, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import { ChainError, decode, query, server, withSource } from "./chain.js";
import { config } from "./config.js";
import { loadKeypair, tryLoadKeypair } from "./signers.js";

const PESO = 10_000_000n; // 7 decimals
const ALLOWANCE = 10_000_000n * PESO;
const MIN_FLOAT = 1_000_000n * PESO;
const TOP_UP = 10_000_000n * PESO;
const ALLOWANCE_LEDGERS = 500_000; // about 29 days
const RENEW_EVERY_MS = 7 * 24 * 3_600_000;

const approvedAt = new Map<string, number>();
const pesoVaults = new Map<string, boolean>();

/** True when the partner key this server holds is the one vaults were deployed with. */
function partnerKey(): Keypair | null {
  const key = tryLoadKeypair(config.identities.keeper);
  if (!key || !config.contracts.pesoToken) return null;
  if (config.fxPartner && key.publicKey() !== config.fxPartner) return null;
  return key;
}

export function fxPartnerAddress(): string | null {
  return config.contracts.pesoToken ? config.fxPartner || partnerKey()?.publicKey() || null : null;
}

/** Vaults deployed before peso jars have no `peso_token` in their config. */
async function holdsPesos(vault: string): Promise<boolean> {
  const known = pesoVaults.get(vault);
  if (known !== undefined) return known;
  const vaultConfig = await query<{ peso_token?: string }>(vault, "config");
  const yes = Boolean(vaultConfig.peso_token);
  pesoVaults.set(vault, yes);
  return yes;
}

async function submit(source: Keypair, contractId: string, fn: string, args: Parameters<typeof Operation.invokeContractFunction>[0]["args"]) {
  return withSource(source.publicKey(), async () => {
    const account = await server.getAccount(source.publicKey());
    let tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: config.networkPassphrase })
      .addOperation(Operation.invokeContractFunction({ contract: contractId, function: fn, args }))
      .setTimeout(60)
      .build();
    try {
      tx = await server.prepareTransaction(tx);
    } catch (error) {
      throw new ChainError(decode(error), fn);
    }
    tx.sign(source);
    const sent = await server.sendTransaction(tx);
    if (sent.status === "ERROR") throw new ChainError(decode(sent.errorResult ?? sent), fn);
    const final = await server.pollTransaction(sent.hash, { attempts: 30 });
    if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new ChainError(decode(final), fn);
    return sent.hash;
  });
}

/** Lets `vault` draw pesos from the partner at settlement. Idempotent; renews weekly. */
export async function ensurePesoAllowance(vault: string, force = false): Promise<void> {
  const partner = partnerKey();
  const token = config.contracts.pesoToken;
  if (!partner || !token || !(await holdsPesos(vault))) return;
  if (!force && Date.now() - (approvedAt.get(vault) ?? 0) < RENEW_EVERY_MS) return;
  const { sequence } = await server.getLatestLedger();
  await submit(partner, token, "approve", [
    Address.fromString(partner.publicKey()).toScVal(),
    Address.fromString(vault).toScVal(),
    nativeToScVal(ALLOWANCE, { type: "i128" }),
    nativeToScVal(sequence + ALLOWANCE_LEDGERS, { type: "u32" }),
  ]);
  approvedAt.set(vault, Date.now());
}

/** Keeps the partner's peso float above 1,000,000 TPHP (minted by the test issuer). */
export async function ensurePesoFloat(): Promise<void> {
  const partner = partnerKey();
  const token = config.contracts.pesoToken;
  const issuer = tryLoadKeypair(config.identities.testIssuer);
  if (!partner || !token || !issuer) return;
  const balance = await query<bigint>(token, "balance", { id: partner.publicKey() });
  if (balance >= MIN_FLOAT) return;
  await submit(loadKeypair(config.identities.testIssuer), token, "mint", [
    Address.fromString(partner.publicKey()).toScVal(),
    nativeToScVal(TOP_UP, { type: "i128" }),
  ]);
}
