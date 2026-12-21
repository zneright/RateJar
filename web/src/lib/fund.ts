// Testnet "Add money": Friendbot XLM for a new account plus minted test
// TUSDC (simulated cash-in; a real deployment would use a SEP-24 anchor).
// A quick test account must trust TUSDC (and TPHP, the peso token jars pay
// out in) first; it signs that itself.

import { addTrustline, type SavedAccount } from "./account";
import { api, type AppConfig } from "./api";

export async function fundAccount(account: SavedAccount, config: AppConfig, amount = 100): Promise<{ url?: string }> {
  let res = await api.fund(amount);
  if (res.needsTrustline && res.asset) {
    await addTrustline(account, res.assets ?? [res.asset], config.rpcUrl, config.networkPassphrase);
    res = await api.fund(amount);
  }
  if (res.needsTrustline) throw new Error("The TUSDC trustline is not active yet; try again in a few seconds");
  return { url: res.url };
}
