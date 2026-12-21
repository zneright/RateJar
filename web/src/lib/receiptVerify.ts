// Live receipt check shared by Receipts and the Judge Playground: re-download
// the ciphertext, hash it in the browser and compare with the on-chain record.

import { api, errorText, type ReceiptMeta } from "./api";
import { sha256Hex } from "./crypto";

export type Verification =
  | { status: "checking" }
  | { status: "verified"; recordedTs: number }
  | { status: "mismatch"; actual: string }
  | { status: "unrecorded" }
  | { status: "shredded" }
  | { status: "error"; message: string };

export async function verifyReceipt(receipt: Pick<ReceiptMeta, "hash" | "shredded_at" | "vault_id">): Promise<Verification> {
  if (receipt.shredded_at) return { status: "shredded" };
  try {
    const [bytes, { record }] = await Promise.all([api.receiptBlob(receipt.hash), api.onchainReceipt(receipt.hash, receipt.vault_id === undefined ? undefined : (receipt.vault_id ?? ""))]);
    const actual = await sha256Hex(bytes);
    if (actual !== receipt.hash) return { status: "mismatch", actual };
    return record ? { status: "verified", recordedTs: record.recordedTs } : { status: "unrecorded" };
  } catch (error) {
    return { status: "error", message: errorText(error) };
  }
}
