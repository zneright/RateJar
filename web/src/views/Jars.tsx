import { Fingerprint, Link2, PiggyBank, Plus, QrCode } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { CashOutCard } from "../components/CashOut";
import { FreezeCard, UnassignedMoney } from "../components/VaultSafety";
import { JarSetup } from "../components/JarSetup";
import { SendMoneyForm } from "../components/SendMoney";
import { JarVessel } from "../components/JarVessel";
import { HouseholdPanel } from "../components/HouseholdPanel";
import { PqLockCard } from "../components/PqLockCard";
import { PageHeader } from "../components/Shell";
import { Address, Button, Card, DemoKeyBadge, EmptyState, Field, Modal, Skeleton } from "../components/ui";
import { api, errorText, type Category, type Jar } from "../lib/api";
import { createLinkKey } from "../lib/crypto";
import { formatTime, parseAmount } from "../lib/format";
import { CATEGORIES, CATEGORY_LABEL, defaultCategory, jarLabel, jarMoney } from "../lib/jars";
import { useApp } from "../lib/store";
import { fundAccount } from "../lib/fund";
import { addTrustline } from "../lib/account";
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

function JarCard({ jar, share, level }: { jar: Jar; share: number; level: number }) {
  const { role, act, wallet, state, config, notify, refresh, mode, account, members, nameOf, pesoBalance, reloadMe, trackTx, memberView } = useApp();
  const money = jarMoney(state);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const units = parseAmount(amount);
  const own = mode === "household";
  // Demo: the connected passkey wallet may be linked as recipient. Own household:
  // whoever this jar pays out to claims with their own account.
  const passkeyRecipient = !own && wallet?.contractId === jar.recipient;
  const iAmRecipient = own && account?.address === jar.recipient;
  const canSign = own || Boolean(config?.demoControls);
  const recipientName = own ? nameOf(jar.recipient) : null;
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
      const base = { method: "claim_from_jar", passkey: true, args: { jarId: jar.id, amount: units!.toString() } };
      trackTx({ ...base, stage: "sign" });
      try {
        const hash = await (await loadWallet()).claimWithPasskey(state!.vault.id, jar.id, units!);
        trackTx({ ...base, stage: "done", result: { hash, url: explorer.tx(hash) } });
        notify({ tone: "verified", title: `Claimed ${money.format(units!)} with passkey (fee sponsored)`, href: explorer.tx(hash), detail: hash });
        await refresh(true);
      } catch (error) {
        trackTx(null);
        notify({ tone: "blocked", title: "Passkey claim failed", detail: errorText(error) });
      }
    });

  return (
    <section id={`jar-${jar.id}`} className="card flex scroll-mt-24 flex-col">
      <header className="flex items-end gap-5 border-b border-line px-6 pt-5 pb-4">
        <JarVessel fill={level} tier={jar.tier} width={72} />
        <div className="min-w-0 flex-1 pb-1">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-card-title">{jarLabel(jar.kind)}</h2>
              <p className="text-caption text-fg-2">
                Goes to{" "}
                <span className="font-medium text-fg">
                  {iAmRecipient ? "you" : recipientName ?? `${jar.recipient.slice(0, 4)}…${jar.recipient.slice(-4)}`}
                </span>
                {passkeyRecipient && " (your passkey)"}
              </p>
              {!memberView && (
                <p className="text-caption text-fg-3">
                  <span className="num">{Math.round(share * 100)}%</span> of your family's money
                </p>
              )}
            </div>
          </div>
          <p className="num mt-3 text-kpi">
            {money.format(jar.balance)}
          </p>
        </div>
      </header>

      <div className="flex-1 space-y-5 p-6 empty:hidden">

        {isEmergency && cap > 0n && (
          <div>
            <div className="mb-1.5 flex justify-between text-xs">
              <span className="text-fg-2">Emergency limit, last 30 days</span>
              <span className="num text-fg-2">{money.format(usedNow)} / {money.format(cap)}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-elevated">
              <div className={`h-full rounded-full ${pct >= 90 ? "bg-blocked" : pct >= 60 ? "bg-pending" : "bg-verified"}`} style={{ width: `${Math.min(pct, 100)}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-fg-3">Up to this limit, the OFW sender or two family co-signers together can approve urgent moves.</p>
          </div>
        )}
      </div>

      <footer className="space-y-3 border-t border-line p-6">
        {iAmRecipient && role !== "ofw" && money.peso && pesoBalance === null && account?.kind === "local" && config && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-pending/30 bg-pending/5 px-4 py-3">
            <p className="text-cell text-fg-2">This jar pays out to you. Set up your wallet once (free) so it can receive pesos.</p>
            <Button
              size="sm"
              variant="action"
              busy={busy === "setup"}
              disabled={busy !== null}
              onClick={() =>
                run("setup", async () => {
                  try {
                    // Activates the account and its TUSDC + TPHP trustlines (the peso
                    // token jars pay out in), confirmed with a $1 Testnet top-up.
                    await fundAccount(account, config, 1);
                    if (config.pesoAsset) await addTrustline(account, [config.pesoAsset], config.rpcUrl, config.networkPassphrase);
                    notify({ tone: "verified", title: "Wallet ready", detail: "This jar can now pay out to you." });
                    await reloadMe();
                  } catch (error) {
                    notify({ tone: "blocked", title: "Wallet setup failed", detail: errorText(error) });
                  }
                })
              }
            >
              Set up wallet
            </Button>
          </div>
        )}
        {(own ? iAmRecipient : role === "family") && (
          <div className="flex gap-2">
            <input className="field" inputMode="decimal" placeholder={`Amount (${money.fieldLabel})`} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label={`Amount for ${jarLabel(jar.kind)}`} />
            {role === "family" && passkeyRecipient && (
              <Button variant="action" busy={busy === "passkey"} disabled={!units || busy !== null} onClick={claimPasskey}>
                <Fingerprint className="size-4" /> Claim
              </Button>
            )}
            {(own ? iAmRecipient : role === "family" && !passkeyRecipient) && (
              <Button
                variant="action"
                busy={busy === "claim"}
                disabled={!units || busy !== null || !canSign}
                onClick={() => run("claim", () => act("claim_from_jar", { jarId: jar.id, amount: units!.toString() }, `Claimed ${money.format(units!)} from ${jarLabel(jar.kind)}`))}
              >
                Claim
              </Button>
            )}

          </div>
        )}

        <details className="group rounded-lg border border-line text-[13px] open:bg-elevated/40">
          <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-fg-2 hover:text-fg">
            Jar details
            <span className="text-fg-3 transition-transform group-open:rotate-90" aria-hidden>›</span>
          </summary>
          <div className="space-y-2.5 border-t border-line px-3 py-3">
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-fg-3" title="CAP-84 muxed address: the vault plus this jar's number">Jar address</span>
              <Address value={jar.address} head={6} tail={8} />
            </div>
            <p className="text-caption text-fg-3">Apps that deposit through the vault use this address to reach this jar. A plain wallet transfer lands in the vault without a jar; the sender then files it.</p>
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-fg-3">Payout account</span>
              <Address value={jar.recipient} head={4} tail={4} href={jar.recipient.startsWith("C") ? explorer.contract(jar.recipient) : explorer.account(jar.recipient)} />
            </div>
            <Button size="sm" variant="ghost" onClick={() => setQrOpen(true)}>
              <QrCode className="size-3.5" /> QR for a store to send a bill
            </Button>
          </div>
        </details>

        <div className="flex flex-wrap items-center gap-2 empty:hidden">
          {own && role === "ofw" && members.length > 1 && (
            <label className="flex items-center gap-2 text-[13px] text-fg-3">
              Pays out to
              <select
                className="field h-8 w-auto py-0 text-[13px]"
                value={members.some((m) => m.address === jar.recipient) ? jar.recipient : ""}
                disabled={busy !== null}
                onChange={(e) => {
                  const recipient = e.target.value;
                  if (!recipient || recipient === jar.recipient) return;
                  const who = nameOf(recipient) ?? "them";
                  void run("link", () => act("set_jar_recipient", { jarId: jar.id, recipient }, `${jarLabel(jar.kind)} now pays out to ${who}`));
                }}
              >
                {!members.some((m) => m.address === jar.recipient) && <option value="">Someone else</option>}
                {members.map((m) => (
                  <option key={m.address} value={m.address}>
                    {m.name || `${m.address.slice(0, 4)}…${m.address.slice(-4)}`}
                    {m.address === account?.address ? " (you)" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!own && role === "ofw" && wallet && !passkeyRecipient && (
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
          {role === "cosigner" && !iAmRecipient && <span className="text-xs text-fg-3">Co-signers approve emergency moves under Requests.</span>}
          {own && role === "family" && !iAmRecipient && <span className="text-xs text-fg-3">The OFW sender picks who each jar pays out to.</span>}
          {(own ? role === "ofw" || iAmRecipient : role === "ofw" || (role === "family" && !passkeyRecipient)) && <DemoKeyBadge className="ml-auto" />}
        </div>
      </footer>

      {qrOpen && <MerchantQrModal jar={jar} onClose={() => setQrOpen(false)} />}
    </section>
  );
}

/** How full to draw a jar: the fullest jar sits at 85%, others in proportion. */
function levelOf(jar: Jar, jars: Jar[]): number {
  const max = jars.reduce((m, j) => (BigInt(j.balance) > m ? BigInt(j.balance) : m), 0n);
  return max === 0n ? 0 : (Number((BigInt(jar.balance) * 10_000n) / max) / 10_000) * 0.85;
}

function shareOf(jar: Jar, jars: Jar[]): number {
  const total = jars.reduce((sum, j) => sum + BigInt(j.balance), 0n);
  return total === 0n ? 0 : Number((BigInt(jar.balance) * 10_000n) / total) / 10_000;
}

/** All jars standing on one shelf: the household budget at a glance. */
function JarShelf({ jars }: { jars: Jar[] }) {
  const { state, memberView } = useApp();
  const money = jarMoney(state);
  const total = jars.reduce((sum, j) => sum + BigInt(j.balance), 0n);
  return (
    <section className="card overflow-hidden" aria-label="Jar shelf">
      <header className="flex items-baseline justify-between gap-4 px-6 pt-5">
        <div>
          <h2 className="text-card-title">{memberView ? "Your jars" : "The jar shelf"}</h2>
          <p className="text-caption text-fg-3">
            {memberView ? "Only the jars that pay out to you. Other family members' jars are private to them." : "Jars fill in proportion to each other; the fullest sets the scale."}
          </p>
        </div>
        <p className="text-right">
          <span className="text-label text-fg-3">{memberView ? "Yours " : "In jars "}</span>
          <span className="num text-card-title">{money.format(total)}</span>
        </p>
      </header>
      {/* One column per jar: vessel, its piece of shelf board, then its label.
          Columns sit edge to edge so the board reads as one shelf per row. */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(68px,1fr))] gap-y-6 px-4 pt-6 pb-5">
        {jars.map((jar) => {
          const share = shareOf(jar, jars);
          return (
            <a
              key={jar.id}
              href={`#jar-${jar.id}`}
              className="group flex flex-col items-center text-center"
              aria-label={`${jarLabel(jar.kind)}: ${money.format(jar.balance)}, ${Math.round(share * 100)}% of the vault`}
            >
              <span className="w-full max-w-[84px] px-1.5 transition-transform duration-200 group-hover:-translate-y-1 motion-reduce:transition-none">
                <JarVessel fill={levelOf(jar, jars)} tier={jar.tier} fluid />
              </span>
              <span className="h-2 w-full border-t border-line-hover bg-elevated" />
              <span className="mt-3 text-label text-fg group-hover:underline">{jarLabel(jar.kind)}</span>
              <span className="num text-cell text-fg-2">{money.format(jar.balance)}</span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

export function Jars() {
  const { state, role, mode, memberView, account } = useApp();
  const jars = state?.jars;
  // Cash-out handles pesos; older USDC vaults don't offer it.
  const paysMe = Boolean(state?.vault.pesoToken && (mode === "demo" ? role === "family" : account && jars?.some((j) => j.recipient === account.address)));
  const [adding, setAdding] = useState(false);
  const isOfw = role === "ofw";
  const ready = Boolean(jars?.length);
  // Arriving from Overview's "Send money" button: scroll to the form once it exists.
  useEffect(() => {
    if (ready && window.location.hash === "#send") document.getElementById("send")?.scrollIntoView({ behavior: "smooth" });
  }, [ready]);
  return (
    <>
      <PageHeader
        title="Family Jars"
        description={
          memberView
            ? "The jars the OFW sender fills for you. Claim from them when you need the money."
            : "Each jar holds money for one need and goes to one person. Send money into them here; that person claims from it. Family members only see their own jars."
        }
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
          <Card title="Make your family's jars">
            <JarSetup />
          </Card>
        ) : (
          <div className="card">
            <EmptyState icon={<PiggyBank className="size-4" />} title={memberView ? "No jars for you yet" : "No jars yet"}>
              {memberView
                ? "When the OFW sender makes a jar that pays out to you, it shows up here."
                : mode === "household"
                  ? "The OFW sender sets up the family's jars. They'll show up here."
                  : "The OFW sender sets up the family's jars. Switch to OFW Sender to create them."}
            </EmptyState>
          </div>
        )
      ) : (
        <>
          <UnassignedMoney />
          <JarShelf jars={jars} />
          {isOfw && (
            <Card id="send" title="Send money" className="mt-5 scroll-mt-24">
              <SendMoneyForm />
            </Card>
          )}
          <div className="mt-5 grid gap-5 md:grid-cols-2">
            {jars.map((jar) => <JarCard key={jar.id} jar={jar} share={shareOf(jar, jars)} level={levelOf(jar, jars)} />)}
          </div>
          {paysMe && (
            <div className="mt-5">
              <CashOutCard always />
            </div>
          )}
        </>
      )}
      {mode === "household" && (
        <div className="mt-5 grid gap-5">
          <HouseholdPanel />
          {/* Extra protection most families never need to touch: folded away by default. */}
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-cell text-fg-2 hover:text-fg">
              <span className="transition-transform group-open:rotate-90" aria-hidden>›</span> Advanced security
            </summary>
            <div className="mt-3 grid gap-5">
              {isOfw && <FreezeCard />}
              <PqLockCard />
            </div>
          </details>
        </div>
      )}
      <Modal open={adding} onClose={() => setAdding(false)} title="Add jars" width="max-w-3xl">
        <JarSetup onDone={() => setAdding(false)} />
      </Modal>
    </>
  );
}
