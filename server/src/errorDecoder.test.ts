import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeError, errorLabel } from "./errorDecoder.js";

const VAULT = "CBQHNAXSI55GX2GN6D67GK7BHVPSLJUGZQEU7WJ5LKR5PNUCGLIMAO4K";
const GUARD = "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA";
const TOKEN = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const known = { [VAULT]: "rate_jar_vault", [GUARD]: "oracle_guard", [TOKEN]: "token" } as const;

// Shaped like a Soroban simulation failure: event log is newest first.
const guardFailure = `HostError: Error(Contract, #109)

Event log (newest first):
   0: [Diagnostic Event] contract:${VAULT}, topics:[error, Error(Contract, #109)], data:"escalating error to VM trap from failed host function call: call"
   1: [Diagnostic Event] contract:${GUARD}, topics:[error, Error(Contract, #109)], data:"contract call failed"`;

test("decodes the oracle guard's jump error through the vault", () => {
  const decoded = decodeError(guardFailure, known);
  assert.equal(decoded.name, "OracleJumpTooHigh");
  assert.equal(decoded.code, 109);
  assert.equal(decoded.source, "oracle_guard");
  assert.equal(errorLabel(decoded), "OracleJumpTooHigh (#109)");
});

test("decodes vault errors by code", () => {
  const decoded = decodeError(`contract:${VAULT}, topics:[error, Error(Contract, #23)]`, known);
  assert.equal(decoded.name, "OverrideExpired");
  assert.equal(decoded.source, "rate_jar_vault");
});

test("token errors that overlap vault codes resolve to the token", () => {
  const raw = `Event log (newest first):
   0: [Diagnostic Event] contract:${VAULT}, topics:[error, Error(Contract, #13)]
   1: [Diagnostic Event] contract:${TOKEN}, topics:[error, Error(Contract, #13)]`;
  const decoded = decodeError(raw, known);
  assert.equal(decoded.name, "TrustlineMissing");
  assert.equal(decoded.source, "token");
});

test("decodes smart-account policy errors", () => {
  assert.equal(decodeError("Error(Contract, #3221)").name, "SpendingLimitExceeded");
  assert.equal(decodeError("Error(Contract, #3201)").name, "InvalidThreshold");
  assert.equal(decodeError("Error(Contract, #3114)").name, "ChallengeInvalid");
});

test("names host auth failures instead of a bare InvalidAction", () => {
  const decoded = decodeError(new Error("HostError: Error(Auth, InvalidAction)"));
  assert.equal(decoded.name, "AuthInvalidAction");
  assert.match(decoded.message, /authorization/);
});

test("falls back to an unknown error with the first line", () => {
  const decoded = decodeError("something odd happened\nmore");
  assert.equal(decoded.name, "UnknownError");
  assert.equal(decoded.message, "something odd happened");
});

test("a bare low code with no diagnostic events is reported as ambiguous", () => {
  const decoded = decodeError("HostError: Error(Contract, #10)", known);
  assert.equal(decoded.name, "InvalidSpreadOrInsufficientBalance");
  assert.match(decoded.message, /no diagnostic events/);
});
