// Standalone, mobile-first merchant upload page (/upload/:token). No sidebar,
// no wallet, no balances: the link only lets a merchant upload one encrypted
// invoice for one jar and see its on-chain SHA-256.

import { CheckCircle2, FileUp, Lock, ShieldAlert } from "lucide-react";
import { BrandLockup } from "../components/BrandMark";
import { JarGlyph } from "../components/JarVessel";
import { useEffect, useState } from "react";
import { Button, SimulatedBadge, Skeleton } from "../components/ui";
import { ThemeToggle } from "../lib/theme";
import { api, errorText, type Category } from "../lib/api";
import { encryptWithFragmentKey } from "../lib/crypto";
import { formatTime, parseAmount } from "../lib/format";
import { CATEGORY_LABEL } from "../lib/jars";
import { explorer } from "../lib/explorer";

type LinkInfo = { category: Category; expiresAt: number; state: "open" | "used" | "expired"; receiptHash: string | null };

export function MerchantUpload({ token }: { token: string }) {
  const [link, setLink] = useState<LinkInfo | null | "missing">(null);
  const [file, setFile] = useState<File | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ hash: string; txHash: string | null } | null>(null);
  const hasKey = new URLSearchParams(window.location.hash.slice(1)).has("k");

  useEffect(() => {
    api.merchantLink(token).then(setLink).catch(() => setLink("missing"));
  }, [token]);

  const units = parseAmount(amount || "0");

  const upload = async () => {
    if (!file || units === null) return;
    setError(null);
    try {
      setBusy("Encrypting on this device…");
      const { ciphertext, hash } = await encryptWithFragmentKey(window.location.hash, file);
      setBusy("Uploading and recording on-chain…");
      const result = await api.merchantUpload(token, ciphertext, hash, units.toString());
      setDone({ hash: result.hash, txHash: result.txHash });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center px-4 py-8 sm:py-14">
      <div className="fixed top-3 right-3">
        <ThemeToggle />
      </div>
      <header className="mb-6 flex flex-col items-center gap-2">
        <BrandLockup />
        <span className="flex items-center gap-2 text-label text-fg-2">
          Merchant invoice upload <SimulatedBadge>Simulated on Testnet</SimulatedBadge>
        </span>
      </header>
      <main className="card w-full max-w-md p-6 shadow-float">
        {link === null ? (
          <div className="space-y-3"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-28 w-full" /></div>
        ) : link === "missing" || link.state !== "open" || !hasKey ? (
          <div className="text-center">
            <ShieldAlert className="mx-auto mb-3 size-6 text-pending" />
            <h1 className="text-base font-semibold">
              {link !== "missing" && link.state === "used" ? "This link was already used" : link !== "missing" && link.state === "expired" ? "This link has expired" : "This link isn't valid"}
            </h1>
            <p className="mt-2 text-[13px] text-fg-2">Ask the family for a new upload link. Each link works once.</p>
          </div>
        ) : done ? (
          <div className="text-center">
            <CheckCircle2 className="mx-auto mb-3 size-7 text-verified" />
            <h1 className="text-base font-semibold">Invoice received</h1>
            <p className="mt-2 text-[13px] text-fg-2">Its fingerprint is recorded on Stellar Testnet:</p>
            <p className="mono mt-3 rounded-lg border border-line bg-elevated p-3 text-left text-[12px] break-all text-fg">{done.hash}</p>
            {done.txHash && (
              <a href={explorer.tx(done.txHash)} target="_blank" rel="noreferrer" className="mt-4 inline-block text-[13px] text-action hover:underline">
                View transaction on Stellar Expert ↗
              </a>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-start gap-3">
              <JarGlyph size={30} fill={0} className="mt-0.5" />
              <div>
              <h1 className="text-card-title">Upload a {CATEGORY_LABEL[link.category].toLowerCase()} invoice</h1>
              <p className="mt-1 text-cell text-fg-3">Single use · expires <span className="num">{formatTime(link.expiresAt)}</span></p>
              </div>
            </div>
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-line-hover bg-elevated/40 px-6 py-10 text-center transition-colors focus-within:border-brand-bright hover:border-brand-bright hover:bg-elevated">
              <FileUp className="mb-2 size-5 text-brand-bright" aria-hidden />
              <span className="text-sm font-medium text-fg">{file ? file.name : "Take a photo or choose a file"}</span>
              <span className="mt-1 text-xs text-fg-3">Encrypted on this device before upload</span>
              <input type="file" accept="image/*,application/pdf" capture="environment" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
            <label className="block">
              <span className="label">Invoice amount (USDC, optional)</span>
              <input className="field num" name="amount" autoComplete="off" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
            {error && <p className="rounded-lg border border-blocked/30 bg-blocked/10 p-3 text-[13px] text-blocked">{error}</p>}
            <Button variant="primary" className="w-full" busy={busy !== null} disabled={!file || units === null} onClick={upload}>
              <Lock className="size-4" /> {busy ?? "Encrypt & send"}
            </Button>
            <p className="text-xs leading-relaxed text-fg-3">
              You can't see the family's balances or other receipts. Merchant invoices in this Testnet demo are simulated; no real
              payment is made.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
