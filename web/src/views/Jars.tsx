import { ArrowDownToLine, Fingerprint, Link2, PiggyBank, Plus, QrCode } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { JarSetup } from "../components/JarSetup";
import { PageHeader } from "../components/Shell";
import { Address, Button, Card, DemoKeyBadge, EmptyState, Field, Modal, Pill, Skeleton } from "../components/ui";
import { api, errorText, type Category, type Jar } from "../lib/api";
import { createLinkKey } from "../lib/crypto";
import { formatTime, formatUsdc, parseAmount } from "../lib/format";
import { CATEGORIES, CATEGORY_LABEL, defaultCategory, jarLabel, TIER_HELP, TIER_TONE } from "../lib/jars";
import { useApp } from "../lib/store";
import { explorer, loadWallet } from "../lib/explorer";

// ----- Merchant QR -----------------------------------------------------------

function MerchantQrModal({ jar, onClose }: { jar: Jar; onClose: () => void }) {
  const { notify } = useApp();
  const [category, setCategory] = useState<Category>(defaultCategory(jar.kind));
  const [ttl, setTtl] = useState("60");
  const [link, setLink] = useState<{ url: string; expiresAt: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    setBusy(true);
    try {
      const created = await api.createMerchantLink(jar.id, category, Number(ttl));
      const fragment = await createLinkKey(created.token, jar.id);
      setLink({ url: `${window.location.origin}${created.path}#${fragment}`, expiresAt: created.expiresAt });
    } catch (error) {
      notify({ tone: "blocked", title: "Could not create merchant link", detail: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Merchant upload link · ${jarLabel(jar.kind)}`}>
      {link ? (
        <div className="space-y-5">
          <div className="mx-auto w-fit rounded-lg bg-white p-4">
            <QRCodeSVG value={link.url} size={196} level="M" />
          </div>
          <div className="flex items-center gap-2 rounded-lg border border-line bg-elevated px-3 py-2">
            <span className="mono min-w-0 flex-1 truncate text-xs text-fg-2">{link.url}</span>
            <Button size="sm" onClick={() => navigator.clipboard.writeText(link.url)}>Copy</Button>
          </div>
          <ul className="space-y-1.5 text-[13px] text-fg-2">
            <li>Works once, for this jar and category only. Expires <span className="num text-fg">{formatTime(link.expiresAt)}</span>.</li>
            <li>The merchant sees no balances, other jars or past receipts.</li>
            <li>The invoice is encrypted in the merchant's browser; the key is in the link's <span className="mono">#k=</span> fragment, which is never sent to the server.</li>
          </ul>
        </div>
      ) : (
        <div className="space-y-5">
          <p className="text-[13px] text-fg-2">
            Give a store or school a single-use link to upload an encrypted invoice straight into this jar's receipts.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Receipt category">
              <select className="field" value={category} onChange={(e) => setCategory(e.target.value as Category)}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
              </select>
            </Field>
            <Field label="Expires after">
              <select className="field" value={ttl} onChange={(e) => setTtl(e.target.value)}>
                <option value="30">30 minutes</option>
                <option value="60">1 hour</option>
                <option value="1440">24 hours</option>
                <option value="10080">7 days</option>
              </select>
            </Field>
          </div>
          <Button variant="primary" busy={busy} onClick={generate}>
            <QrCode className="size-4" /> Generate link &amp; QR
          </Button>
        </div>
      )}
    </Modal>
  );
}

// ----- Jar card --------------------------------------------------------------

function JarCard({ jar }: { jar: Jar }) {
  const { role, act, wallet, state, config, notify, refresh } = useApp();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const units = parseAmount(amount);
  const passkeyRecipient = wallet?.contractId === jar.recipient;
  const isEmergency = jar.tier === "Emergency";
  const cap = BigInt(jar.fastLaneCap);
  const used = BigInt(jar.fastLaneUsed);
  const windowFresh = jar.fastLaneWindowStart > 0 && Date.now() / 1000 - jar.fastLaneWindowStart < 30 * 86_400;
  const usedNow = windowFresh ? used : 0n;
  const pct = cap > 0n ? Number((usedNow * 10_000n) / cap) / 100 : 0;

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
      setAmount("");
    } finally {
      setBusy(null);
    }
  };

  const claimPasskey = () =>
    run("passkey", async () => {
      try {
        const hash = await (await loadWallet()).claimWithPasskey(state!.vault.id, jar.id, units!);
        notify({ tone: "verified", title: `Claimed ${amount} USDC with passkey (fee sponsored)`, href: explorer.tx(hash), detail: hash });
        await refresh(true);
      } catch (error) {
        notify({ tone: "blocked", title: "Passkey claim failed", detail: errorText(error) });
      }
    });

  return (
    <section className="card flex flex-col">
      <header className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
        <div>
          <h2 className="text-sm font-semibold">{jarLabel(jar.kind)}</h2>
          <p className="mt-0.5 text-xs text-fg-3">Jar {jar.id}</p>
        </div>
        <Pill tone={TIER_TONE[jar.tier]} className="cursor-help" >
          <span title={TIER_HELP[jar.tier]}>{jar.tier}</span>
        </Pill>
      </header>

      <div className="flex-1 space-y-5 p-6">
        <div>
          <p className="text-xs text-fg-2">Balance</p>
          <p className="num mt-1 text-[28px] leading-9 font-semibold tracking-tight">
            {formatUsdc(jar.balance)} <span className="text-sm font-normal text-fg-3">USDC</span>
          </p>
        </div>

        <div className="space-y-2 text-[13px]">
          <div className="flex items-center justify-between gap-3">
            <span className="shrink-0 text-fg-3">Deposit address</span>
            <Address value={jar.address} head={6} tail={8} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="shrink-0 text-fg-3">Recipient</span>
            <span className="flex items-center gap-2">
              {passkeyRecipient && <Pill tone="verified">Your passkey</Pill>}
              <Address value={jar.recipient} head={4} tail={4} href={jar.recipient.startsWith("C") ? explorer.contract(jar.recipient) : explorer.account(jar.recipient)} />
            </span>
          </div>
        </div>

        {isEmergency && cap > 0n && (
          <div>
            <div className="mb-1.5 flex justify-between text-xs">
              <span className="text-fg-2">Fast lane, rolling 30 days</span>
              <span className="num text-fg-2">{formatUsdc(usedNow)} / {formatUsdc(cap)} USDC</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-elevated">
              <div className={`h-full rounded-full ${pct >= 90 ? "bg-blocked" : pct >= 60 ? "bg-pending" : "bg-verified"}`} style={{ width: `${Math.min(pct, 100)}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-fg-3">Either the OFW sender or both family co-signers can approve within this cap.</p>
          </div>
        )}
      </div>

      <footer className="space-y-3 border-t border-line p-6">
        {(role === "family" || role === "ofw") && (
          <div className="flex gap-2">
            <input className="field" inputMode="decimal" placeholder="Amount (USDC)" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label={`Amount for ${jarLabel(jar.kind)}`} />
            {role === "family" && passkeyRecipient && (
              <Button variant="action" busy={busy === "passkey"} disabled={!units || busy !== null} onClick={claimPasskey}>
                <Fingerprint className="size-4" /> Claim
              </Button>
            )}
            {role === "family" && !passkeyRecipient && (
              <Button
                variant="action"
                busy={busy === "claim"}
                disabled={!units || busy !== null || !config?.demoControls}
                onClick={() => run("claim", () => act("claim_from_jar", { jarId: jar.id, amount: units!.toString() }, `Claimed ${amount} USDC from ${jarLabel(jar.kind)}`))}
              >
                Claim
              </Button>
            )}
            {role === "ofw" && (
              <Button
                variant="action"
                busy={busy === "deposit"}
                disabled={!units || busy !== null || !config?.demoControls}
                onClick={() => run("deposit", () => act("deposit_to_jar", { jarId: jar.id, amount: units!.toString() }, `Deposited ${amount} USDC via ${jar.address.slice(0, 6)}…`))}
              >
                <ArrowDownToLine className="size-4" /> Deposit
              </Button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => setQrOpen(true)}>
            <QrCode className="size-3.5" /> Merchant QR
          </Button>
          {role === "ofw" && wallet && !passkeyRecipient && (
            <Button
              size="sm"
              variant="ghost"
              busy={busy === "link"}
              disabled={busy !== null || !config?.demoControls}
              onClick={() => run("link", () => act("set_jar_recipient", { jarId: jar.id, recipient: wallet.contractId }, `${jarLabel(jar.kind)} now pays out to the passkey wallet`))}
              title="Make the connected passkey wallet this jar's recipient"
            >
              <Link2 className="size-3.5" /> Link passkey wallet
            </Button>
          )}
          {role === "cosigner" && <span className="text-xs text-fg-3">Co-signers approve emergency overrides from Overrides.</span>}
          {(role === "ofw" || (role === "family" && !passkeyRecipient)) && <DemoKeyBadge className="ml-auto" />}
        </div>
      </footer>

      {qrOpen && <MerchantQrModal jar={jar} onClose={() => setQrOpen(false)} />}
    </section>
  );
}

export function Jars() {
  const { state, role } = useApp();
  const jars = state?.jars;
  const [adding, setAdding] = useState(false);
  const isOfw = role === "ofw";
  return (
    <>
      <PageHeader
        title="Family Jars"
        description="One vault, one CAP-84 muxed W… address per jar. Deposits route by the jar id inside the address."
        action={
          isOfw && jars && jars.length > 0 && jars.length < 8 ? (
            <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
              <Plus className="size-3.5" /> Add jars
            </Button>
          ) : undefined
        }
      />
      {!jars ? (
        <div className="grid gap-5 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[380px]" />)}</div>
      ) : jars.length === 0 ? (
        isOfw ? (
          <Card title="Set up your family's jars">
            <p className="mb-5 text-[13px] text-fg-2">
              Only create the jars your family actually needs. Describe them in one line and review the suggestion before anything goes on-chain.
            </p>
            <JarSetup />
          </Card>
        ) : (
          <div className="card">
            <EmptyState icon={<PiggyBank className="size-4" />} title="No jars yet">
              The OFW sender sets up the family's jars. Switch to OFW Sender to create them.
            </EmptyState>
          </div>
        )
      ) : (
        <div className="grid gap-5 md:grid-cols-2">{jars.map((jar) => <JarCard key={jar.id} jar={jar} />)}</div>
      )}
      <Modal open={adding} onClose={() => setAdding(false)} title="Add jars" width="max-w-3xl">
        <JarSetup onDone={() => setAdding(false)} />
      </Modal>
    </>
  );
}
