// Accounts kept in this browser, and the server session for the active one.
//
// - Quick test account: an Ed25519 key generated here and stored in this
//   browser's localStorage. Testnet only, badged as such in the UI.
// - Passkey wallet: a C... smart account (smart-account-kit); the passkey
//   never leaves the device, and this module only remembers its address.
//
// Either kind signs its own Soroban auth entries in the browser. The server
// sponsors the network fee but never sees a key.

export type AccountKind = "local" | "passkey";

export interface SavedAccount {
  address: string;
  kind: AccountKind;
  /** Quick test accounts only: the Testnet secret, kept in this browser. */
  secret?: string;
  name?: string;
}

interface Session {
  token: string;
  expiresAt: number;
}

const ACCOUNTS = "ratejar-accounts";
const ACTIVE = "ratejar-active";
const sessionKey = (address: string) => `ratejar-session:${address}`;
const EVENT = "ratejar-account";

const sdk = () => import("@stellar/stellar-sdk");

export function savedAccounts(): SavedAccount[] {
  try {
    return JSON.parse(localStorage.getItem(ACCOUNTS) ?? "[]") as SavedAccount[];
  } catch {
    return [];
  }
}

function saveAccounts(list: SavedAccount[]): void {
  localStorage.setItem(ACCOUNTS, JSON.stringify(list));
  window.dispatchEvent(new Event(EVENT));
}

export function upsertAccount(account: SavedAccount): void {
  const list = savedAccounts().filter((a) => a.address !== account.address);
  saveAccounts([...list, account]);
}

// The active account is per browser tab (sessionStorage), so one browser can
// show different people side by side, e.g. the sender in one tab and a family
// member in another. A new tab starts with the account used last (localStorage).
export function activeAccount(): SavedAccount | null {
  const address = sessionStorage.getItem(ACTIVE) ?? localStorage.getItem(ACTIVE);
  return savedAccounts().find((a) => a.address === address) ?? null;
}

export function setActive(address: string | null): void {
  if (address) {
    sessionStorage.setItem(ACTIVE, address);
    localStorage.setItem(ACTIVE, address);
  } else {
    // Log out in this tab only; other tabs keep their person signed in.
    const current = sessionStorage.getItem(ACTIVE) ?? localStorage.getItem(ACTIVE);
    sessionStorage.setItem(ACTIVE, "");
    if (localStorage.getItem(ACTIVE) === current) localStorage.removeItem(ACTIVE);
  }
  window.dispatchEvent(new Event(EVENT));
}

export function onAccountChange(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", fn);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener("storage", fn);
  };
}

export function session(address: string): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(sessionKey(address)) ?? "null") as Session | null;
    return s && s.expiresAt - 300 > Date.now() / 1000 ? s : null;
  } catch {
    return null;
  }
}

export function saveSession(address: string, s: Session): void {
  localStorage.setItem(sessionKey(address), JSON.stringify(s));
  window.dispatchEvent(new Event(EVENT));
}

export function clearSession(address: string): void {
  localStorage.removeItem(sessionKey(address));
  window.dispatchEvent(new Event(EVENT));
}

/** Bearer header for the active account, when it has a live session. */
export function authHeader(): Record<string, string> {
  const account = activeAccount();
  const s = account ? session(account.address) : null;
  return s ? { authorization: `Bearer ${s.token}` } : {};
}

/** Forgets an account in this browser (a quick account's key is gone for good). */
export function removeAccount(address: string): void {
  clearSession(address);
  saveAccounts(savedAccounts().filter((a) => a.address !== address));
  if (localStorage.getItem(ACTIVE) === address) setActive(null);
}

export async function createQuickAccount(): Promise<SavedAccount> {
  const { Keypair } = await sdk();
  const kp = Keypair.random();
  const account: SavedAccount = { address: kp.publicKey(), kind: "local", secret: kp.secret() };
  upsertAccount(account);
  return account;
}

/** Signs a sign-in challenge: Ed25519 over the message, or a passkey auth entry. */
export async function proveChallenge(
  account: SavedAccount,
  challenge: { kind: AccountKind; message?: string; entry?: string; validUntil?: number },
): Promise<string> {
  if (account.kind === "local") {
    const { Keypair } = await sdk();
    const signature = Keypair.fromSecret(account.secret!).sign(new TextEncoder().encode(challenge.message!) as never);
    return bytesToBase64(signature);
  }
  const { signEntryWithPasskey } = await import("./stellar");
  return signEntryWithPasskey(challenge.entry!, challenge.validUntil!, account.address);
}

/** Signs one Soroban auth entry for a vault call. */
export async function signEntry(account: SavedAccount, entry: string, validUntil: number, passphrase: string): Promise<string> {
  if (account.kind === "local") {
    const { Keypair, authorizeEntry, xdr } = await sdk();
    const signed = await authorizeEntry(
      xdr.SorobanAuthorizationEntry.fromXdr(entry, "base64"),
      Keypair.fromSecret(account.secret!),
      validUntil,
      passphrase,
    );
    return signed.toXdr("base64");
  }
  const { signEntryWithPasskey } = await import("./stellar");
  return signEntryWithPasskey(entry, validUntil, account.address);
}

/** A quick account must trust the test tokens (TUSDC, TPHP) before it can hold any. One transaction. */
export async function addTrustline(account: SavedAccount, assets: string[], rpcUrl: string, passphrase: string): Promise<string> {
  if (account.kind !== "local") throw new Error("Passkey wallets hold the token without a trustline");
  const { Asset, BASE_FEE, Keypair, Operation, TransactionBuilder, rpc } = await sdk();
  const server = new rpc.Server(rpcUrl);
  const source = await server.getAccount(account.address);
  const builder = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: passphrase });
  for (const asset of assets) {
    const [code, issuer] = asset.split(":");
    builder.addOperation(Operation.changeTrust({ asset: new Asset(code!, issuer!) }));
  }
  const tx = builder.setTimeout(60).build();
  tx.sign(Keypair.fromSecret(account.secret!));
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("Could not add the test token trustlines");
  const final = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error("Trustline transaction failed");
  return sent.hash;
}

/**
 * Cash-out hand-off: a quick account pays a classic asset (TPHP) to the cash-out
 * partner, the way a SEP-24 withdrawal pays the anchor. `units` has 7 decimals.
 */
export async function payAsset(
  account: SavedAccount,
  asset: string,
  to: string,
  units: bigint,
  rpcUrl: string,
  passphrase: string,
): Promise<string> {
  if (account.kind !== "local") throw new Error("Cash-out works with a quick account for now");
  if (units <= 0n) throw new Error("Enter an amount above zero");
  const { Asset, BASE_FEE, Keypair, Operation, TransactionBuilder, rpc } = await sdk();
  const [code, issuer] = asset.split(":");
  const whole = units / 10_000_000n;
  const frac = (units % 10_000_000n).toString().padStart(7, "0");
  const server = new rpc.Server(rpcUrl);
  const source = await server.getAccount(account.address);
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(Operation.payment({ destination: to, asset: new Asset(code!, issuer!), amount: `${whole}.${frac}` }))
    .setTimeout(60)
    .build();
  tx.sign(Keypair.fromSecret(account.secret!));
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("The cash-out payment was refused; check your peso balance");
  const final = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error("The cash-out payment failed on Stellar");
  return sent.hash;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function shortAddress(address: string, head = 4, tail = 4): string {
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}
