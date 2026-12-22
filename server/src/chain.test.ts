import assert from "node:assert/strict";
import { test } from "node:test";
import { StrKey, type xdr } from "@stellar/stellar-sdk";
import { contractErrorLines } from "./chain.js";
import { decodeError } from "./errorDecoder.js";

const VAULT = "CBQHNAXSI55GX2GN6D67GK7BHVPSLJUGZQEU7WJ5LKR5PNUCGLIMAO4K";
const TOKEN = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const known = { [VAULT]: "rate_jar_vault", [TOKEN]: "token" } as const;

const hex = (id: string) => Buffer.from(StrKey.decodeContract(id)).toString("hex");
const event = (id: string | null, topic: unknown) =>
  ({ event: { contractId: id && { toString: () => hex(id) }, body: { type: "v0", v0: { topics: [topic] } } } }) as unknown as xdr.DiagnosticEvent;
const contractError = (code: number) => ({ type: "scvError", error: { type: "sceContract", contractCode: code } });

test("events sent apart from the message still say which contract failed", () => {
  const lines = contractErrorLines([event(null, { type: "scvSymbol" }), event(VAULT, contractError(2))]);
  const decoded = decodeError(["HostError: Error(Contract, #2)", ...lines].join("\n"), known);
  assert.equal(decoded.name, "Frozen");
  assert.equal(decoded.source, "rate_jar_vault");
});

test("a token failure that the vault passes on is blamed on the token", () => {
  // RPC lists events oldest first: the token fails, then the vault escalates it.
  const lines = contractErrorLines([event(TOKEN, contractError(10)), event(VAULT, contractError(10))]);
  const decoded = decodeError(["HostError: Error(Contract, #10)", ...lines].join("\n"), known);
  assert.equal(decoded.name, "InsufficientBalance");
  assert.equal(decoded.source, "token");
});
