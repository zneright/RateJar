// "Fund" for a new Testnet account: Friendbot XLM plus 100 test TUSDC.
// A quick test account must trust TUSDC first; it signs that itself.

import { addTrustline, type SavedAccount } from "./account";
import { api, type AppConfig } from "./api";

export async function fundAccount(account: SavedAccount, config: AppConfig): Promise<{ url?: string }> {
  let res = await api.fund();
  if (res.needsTrustline && res.asset) {
    await addTrustline(account, res.asset, config.rpcUrl, config.networkPassphrase);
    res = await api.fund();
  }
  if (res.needsTrustline) throw new Error("The TUSDC trustline is not active yet; try again in a few seconds");
  return { url: res.url };
}
