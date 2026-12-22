import assert from "node:assert/strict";
import { test } from "node:test";
import { buildVaultCall, VaultCallError, type CallContext } from "./vaultCalls.js";

const ME = "GBFGFQKDMRDTKN4NNEZDIRVNO5S4IDLKHY5WDVZ3P75XAVVLZRTNRFFZ";
const PARTNER = "GC7TLNFQS6HDZ3HO62SGVPEXJFANE357RMP6NCYNLVSBQRJMYYFGWXM3";
const PESO = "CADRUDTNYSAJKX62OPM55WWEQSYPDJ5OAYTB2V6AJOHFMFNXZ262B3UL";
const VAULT = "CBQSLV76PKPIJYPFX3IXTRW3F5N526GIRVMVBMCVFLYX2AIO6XMVLDXR";
const ctx: CallContext = { vaultId: VAULT, me: ME, owner: ME, cosigners: [], pesoToken: PESO, cashOutPartner: PARTNER };

test("cash_out pays the configured partner from the caller, whatever the client sends", () => {
  const call = buildVaultCall("cash_out", { amount: "12345678900000", target: "gcash", to: ME, from: PARTNER }, ctx);
  assert.equal(call.contractId, PESO);
  assert.equal(call.fn, "transfer");
  assert.deepEqual(call.args, { from: ME, to: PARTNER, amount: 12_345_678_900_000n });
  assert.equal(call.summary, "Cash out ₱1,234,567.89 to GCash");
});

test("cash_out refuses zero, malformed amounts, unknown targets and a server without a partner", () => {
  for (const args of [
    { amount: "0", target: "gcash" },
    { amount: "-5", target: "gcash" },
    { amount: 5, target: "gcash" },
    { amount: "5", target: "constructor" },
    { amount: "5" },
  ]) {
    assert.throws(() => buildVaultCall("cash_out", args, ctx), VaultCallError);
  }
  assert.throws(() => buildVaultCall("cash_out", { amount: "5", target: "maya" }, { ...ctx, cashOutPartner: "" }), VaultCallError);
});

test("emergency_freeze needs an explicit boolean, so a bad request can't unfreeze", () => {
  assert.deepEqual(buildVaultCall("emergency_freeze", { frozen: true }, ctx).args, { frozen: true });
  for (const frozen of [undefined, "false", 0]) {
    assert.throws(() => buildVaultCall("emergency_freeze", { frozen }, ctx), VaultCallError);
  }
});

test("ordinary calls stay on the vault contract", () => {
  assert.equal(buildVaultCall("claim_from_jar", { jarId: 1, amount: "5" }, ctx).contractId, undefined);
  assert.throws(() => buildVaultCall("transfer", {}, ctx), VaultCallError);
});
