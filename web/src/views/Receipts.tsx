import { Eye, FilePlus2, FileUp, Flame, Lock, ReceiptText, ShieldCheck, ShieldX } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { PageHeader } from "../components/Shell";
import { Button, Card, DemoKeyBadge, EmptyState, Field, Modal, Pill, RoleNote, Skeleton, TxLink, type Tone } from "../components/ui";
import { api, errorText, type Category, type ReceiptMeta } from "../lib/api";
import { claimLinkKey, decrypt, dropLinkKey, encryptForJar, hasKey, pendingLinkTokens, sha256Hex, shredKey, type FileHeader } from "../lib/crypto";
import { formatTime, formatUsdc, parseAmount, shortHash } from "../lib/format";
import { CATEGORIES, CATEGORY_LABEL, defaultCategory, jarName } from "../lib/jars";
import { JarGlyph } from "../components/JarVessel";
import { useApp } from "../lib/store";
import { explorer } from "../lib/explorer";

type Verification =
  | { status: "checking" }
  | { status: "verified"; recordedTs: number }
  | { status: "mismatch"; actual: string }
  | { status: "unrecorded" }
  | { status: "shredded" }
  | { status: "error"; message: string };

const VERIFY_VIEW: Record<Verification["status"], { tone: Tone; label: string }> = {
  checking: { tone: "neutral", label: "Checking…" },
  verified: { tone: "verified", label: "Verified On-Chain" },
  mismatch: { tone: "blocked", label: "Hash Mismatch — Altered File" },
  unrecorded: { tone: "pending", label: "Not saved on-chain yet" },
  shredded: { tone: "neutral", label: "Deleted (crypto-shredded)" },
  error: { tone: "pending", label: "Could not verify" },
};

/** Re-downloads the ciphertext, hashes it in the browser and compares with the chain. */
async function verify(receipt: ReceiptMeta): Promise<Verification> {
  if (receipt.shredded_at) return { status: "shredded" };
  try {
    const [bytes, { record }] = await Promise.all([api.receiptBlob(receipt.hash), api.onchainReceipt(receipt.hash)]);
    const actual = await sha256Hex(bytes);
    if (actual !== receipt.hash) return { status: "mismatch", actual };
    return record ? { status: "verified", recordedTs: record.recordedTs } : { status: "unrecorded" };
  } catch (error) {
    return { status: "error", message: errorText(error) };
  }
}

// ----- Upload -------------------------------------------------------------------

function UploadForm({ replaces, onDone }: { replaces?: ReceiptMeta; onDone: () => void }) {
  const { state, act, notify, config } = useApp();
  const jars = state?.jars ?? [];
  const [jarId, setJarId] = useState(replaces?.jar_id ?? jars[0]?.id ?? 1);
  const [category, setCategory] = useState<Category>(replaces?.category ?? defaultCategory(jars[0]?.kind ?? ""));
  const [amount, setAmount] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const units = parseAmount(amount || "0");

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files[0];
    if (dropped) setFile(dropped);
  };

  const submit = async () => {
    if (!file || units === null) return;
    try {
      setStep("Encrypting in your browser…");
      const { ciphertext, hash } = await encryptForJar(jarId, file);
      setStep("Uploading ciphertext…");
      await api.uploadReceipt(ciphertext, hash, { jarId, category, amountHint: units.toString(), replacesHash: replaces?.hash });
      setStep("Recording SHA-256 on-chain…");
      const tx = await act(
        "record_receipt",
        { jarId, hash, amountHint: units.toString(), category, replacesHash: replaces?.hash ?? null },
        replaces ? "Revised invoice recorded on-chain" : "Receipt hash recorded on-chain",
        "family",
      );
      if (tx) await api.markOnchain(hash, tx.hash);
      onDone();
    } catch (error) {
      notify({ tone: "blocked", title: "Upload failed", detail: errorText(error) });
    } finally {
      setStep(null);
    }
  };

  return (
    <div className="space-y-4">
      {replaces && (
        <p className="rounded-lg border border-line bg-elevated px-4 py-3 text-[13px] text-fg-2">
          Revising <span className="mono text-fg">{shortHash(replaces.hash)}</span>. The original stays on-chain; the revision links to
          it with <span className="mono">replaces_hash</span> (append-only, in line with BIR RMC No. 98-2026).
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Jar">
          <select className="field" value={jarId} disabled={!!replaces} onChange={(e) => {
            const id = Number(e.target.value);
            setJarId(id);
            setCategory(defaultCategory(jars.find((j) => j.id === id)?.kind ?? ""));
          }}>
            {jars.map((jar) => <option key={jar.id} value={jar.id}>{jarName(jars, jar.id)}</option>)}
          </select>
        </Field>
        <Field label="Category">
          <select className="field" value={category} onChange={(e) => setCategory(e.target.value as Category)}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
        </Field>
        <Field label="Amount hint (USDC)">
          <input className="field" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      </div>
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-6 py-8 text-center transition-colors ${
          dragging ? "border-action bg-action/5" : "border-line-hover hover:border-fg-3"
        }`}
      >
        <FileUp className="mb-2 size-5 text-fg-3" />
        <span className="text-sm text-fg">{file ? file.name : "Drop a receipt or click to choose"}</span>
        <span className="mt-1 text-xs text-fg-3">
          {file ? `${(file.size / 1024).toFixed(1)} KB · encrypted with AES-256-GCM before upload` : "Image or PDF, up to 8 MB. Encrypted in this browser."}
        </span>
        <input type="file" className="sr-only" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DemoKeyBadge />
        <Button variant="primary" busy={step !== null} disabled={!file || units === null || !config?.demoControls} onClick={submit}>
          <Lock className="size-4" /> {step ?? "Lock & save"}
        </Button>
      </div>
    </div>
  );
}

// ----- Preview --------------------------------------------------------------------

function PreviewModal({ receipt, onClose }: { receipt: ReceiptMeta; onClose: () => void }) {
  const [view, setView] = useState<{ url: string; header: FileHeader; text?: string } | { error: string } | null>(null);

  useEffect(() => {
    let url: string | null = null;
    (async () => {
      try {
        const bytes = await api.receiptBlob(receipt.hash);
        const { header, data } = await decrypt(receipt.hash, bytes);
        url = URL.createObjectURL(new Blob([data as BlobPart], { type: header.type }));
        setView({ url, header, text: header.type.startsWith("text/") ? new TextDecoder().decode(data) : undefined });
      } catch (error) {
        setView({ error: error instanceof DOMException ? "Decryption failed: the ciphertext was altered or the key is wrong." : errorText(error) });
      }
    })();
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [receipt.hash]);

  return (
    <Modal open onClose={onClose} title="Decrypted receipt" width="max-w-2xl">
      {!view ? (
        <Skeleton className="h-72 w-full" />
      ) : "error" in view ? (
        <p className="rounded-lg border border-blocked/30 bg-blocked/10 p-4 text-[13px] text-blocked">{view.error}</p>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-[13px]">
            <span className="truncate text-fg">{view.header.name}</span>
            <span className="num text-fg-3">{(view.header.size / 1024).toFixed(1)} KB</span>
          </div>
          <div className="overflow-hidden rounded-lg border border-line bg-canvas">
            {view.header.type.startsWith("image/") ? (
              <img src={view.url} alt={view.header.name} className="mx-auto max-h-[60vh] object-contain" />
            ) : view.header.type === "application/pdf" ? (
              <iframe src={view.url} title={view.header.name} className="h-[60vh] w-full" />
            ) : view.text !== undefined ? (
              <pre className="p-4 text-[13px] whitespace-pre-wrap text-fg-2">{view.text}</pre>
            ) : (
              <p className="p-6 text-[13px] text-fg-2">Preview not available for {view.header.type}.</p>
            )}
          </div>
          <p className="text-xs text-fg-3">Decrypted locally. The server only ever held ciphertext.</p>
        </div>
      )}
    </Modal>
  );
}

// ----- Row ---------------------------------------------------------------------------

function ReceiptRow({ receipt, revisionOf, onPreview, onRevise, onShred, version }: {
  receipt: ReceiptMeta;
  revisionOf?: ReceiptMeta;
  onPreview: () => void;
  onRevise: () => void;
  onShred: () => void;
  version: number;
}) {
  const { state, role } = useApp();
  const [check, setCheck] = useState<Verification>({ status: "checking" });
  const [keyHere, setKeyHere] = useState(false);

  useEffect(() => {
    let alive = true;
    setCheck({ status: "checking" });
    void verify(receipt).then((v) => alive && setCheck(v));
    void hasKey(receipt.hash).then((k) => alive && setKeyHere(k));
    return () => {
      alive = false;
    };
  }, [receipt, version]);

  const view = VERIFY_VIEW[check.status];
  const Icon = check.status === "mismatch" ? ShieldX : ShieldCheck;

  return (
    <li className="flex flex-col gap-4 px-6 py-4 lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{CATEGORY_LABEL[receipt.category]}</span>
          <span className="inline-flex items-center gap-1 text-label text-fg-3">
            <JarGlyph size={13} tier={state?.jars.find((j) => j.id === receipt.jar_id)?.tier} />
            {jarName(state?.jars, receipt.jar_id)}
          </span>
          <Pill tone={receipt.role === "Merchant" ? "action" : "neutral"}>{receipt.role}</Pill>
          {receipt.replaces_hash && <Pill>Revision</Pill>}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-3">
          <span className="mono" title={receipt.hash}>sha256 {shortHash(receipt.hash)}</span>
          <span className="num">{formatUsdc(receipt.amount_hint)} USDC</span>
          <span className="num">{formatTime(receipt.created_at)}</span>
          {revisionOf && <span>revises <span className="mono">{shortHash(revisionOf.hash, 6)}</span></span>}
          {receipt.onchain_tx && <TxLink hash={receipt.onchain_tx} href={explorer.tx(receipt.onchain_tx)} label="record tx" />}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={view.tone} dot={check.status !== "checking"}>
          {check.status !== "checking" && check.status !== "shredded" && <Icon className="size-3" />}
          {view.label}
        </Pill>
        {!receipt.shredded_at && (
          <>
            <Button size="sm" variant="ghost" disabled={!keyHere} onClick={onPreview} title={keyHere ? "Decrypt and preview" : "No key for this receipt in this browser"}>
              <Eye className="size-3.5" /> View
            </Button>
            {role === "family" && (
              <Button size="sm" variant="ghost" onClick={onRevise}>
                <FilePlus2 className="size-3.5" /> New version
              </Button>
            )}
            <Button size="sm" variant="ghost" className="text-fg-3 hover:text-blocked" onClick={onShred}>
              <Flame className="size-3.5" /> Delete
            </Button>
          </>
        )}
      </div>
    </li>
  );
}

// ----- Page ------------------------------------------------------------------------

export function Receipts() {
  const { role, notify } = useApp();
  const [receipts, setReceipts] = useState<ReceiptMeta[] | null>(null);
  const [filter, setFilter] = useState<Category | "ALL">("ALL");
  const [uploadOpen, setUploadOpen] = useState<{ replaces?: ReceiptMeta } | null>(null);
  const [preview, setPreview] = useState<ReceiptMeta | null>(null);
  const [shredding, setShredding] = useState<ReceiptMeta | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    // File keys for merchant uploads that arrived through this browser's links.
    for (const token of await pendingLinkTokens()) {
      try {
        const link = await api.merchantLink(token);
        if (link.receiptHash) await claimLinkKey(token, link.receiptHash);
        else if (link.state === "expired") await dropLinkKey(token);
      } catch {
        await dropLinkKey(token);
      }
    }
    const { receipts: all } = await api.receipts();
    setReceipts(all);
    setVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    void load().catch((error) => notify({ tone: "blocked", title: "Could not load receipts", detail: errorText(error) }));
  }, [load, notify]);

  const byHash = useMemo(() => new Map((receipts ?? []).map((r) => [r.hash, r])), [receipts]);
  const shown = (receipts ?? []).filter((r) => filter === "ALL" || r.category === filter);

  const shred = async () => {
    if (!shredding) return;
    setBusy(true);
    try {
      await shredKey(shredding.hash);
      await api.shredReceipt(shredding.hash);
      notify({ tone: "verified", title: "Receipt crypto-shredded", detail: "Key destroyed and ciphertext deleted. The on-chain hash remains as a content-free audit record." });
      setShredding(null);
      await load();
    } catch (error) {
      notify({ tone: "blocked", title: "Shred failed", detail: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Receipts"
        description="Photos of bills and receipts, so everyone can see where the money went. Files are locked so only your family can open them; the blockchain keeps a fingerprint that proves nobody changed them."
        action={role === "family" && <Button variant="primary" onClick={() => setUploadOpen({})}><FileUp className="size-4" /> Upload receipt</Button>}
      />

      {role !== "family" && (
        <div className="mb-5">
          <RoleNote>Family members upload receipts; merchants upload through single-use QR links from Family Jars. Anyone can verify hashes here.</RoleNote>
        </div>
      )}

      <Card padded={false}>
        <div className="flex flex-wrap gap-1.5 border-b border-line px-6 py-3">
          {(["ALL", ...CATEGORIES] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setFilter(c)}
              className={`h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors ${filter === c ? "bg-elevated text-fg" : "text-fg-3 hover:text-fg-2"}`}
            >
              {c === "ALL" ? "All" : CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
        {!receipts ? (
          <div className="space-y-3 p-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        ) : shown.length === 0 ? (
          <EmptyState icon={<ReceiptText className="size-4" />} title={filter === "ALL" ? "No receipts yet" : `No ${CATEGORY_LABEL[filter]} receipts`}>
            Upload a receipt as a family member, or share a merchant QR link from a jar.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {shown.map((receipt) => (
              <ReceiptRow
                key={receipt.hash}
                receipt={receipt}
                version={version}
                revisionOf={receipt.replaces_hash ? byHash.get(receipt.replaces_hash) : undefined}
                onPreview={() => setPreview(receipt)}
                onRevise={() => setUploadOpen({ replaces: receipt })}
                onShred={() => setShredding(receipt)}
              />
            ))}
          </ul>
        )}
      </Card>

      {uploadOpen && (
        <Modal open onClose={() => setUploadOpen(null)} title={uploadOpen.replaces ? "Attach revised invoice" : "Upload encrypted receipt"} width="max-w-xl">
          <UploadForm
            replaces={uploadOpen.replaces}
            onDone={() => {
              setUploadOpen(null);
              void load();
            }}
          />
        </Modal>
      )}
      {preview && <PreviewModal receipt={preview} onClose={() => setPreview(null)} />}
      {shredding && (
        <Modal open onClose={() => setShredding(null)} title="Delete this receipt for good?">
          <div className="space-y-4 text-[13px] text-fg-2">
            <p>This permanently destroys the decryption key in this browser and deletes the stored ciphertext. It cannot be undone.</p>
            <p>The SHA-256 on-chain stays as an append-only audit record that reveals nothing about the contents (R.A. 10173 / NPC AO 2020-032 erasure by key destruction).</p>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setShredding(null)}>Keep</Button>
              <Button variant="danger" busy={busy} onClick={shred}><Flame className="size-4" /> Delete for good</Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
