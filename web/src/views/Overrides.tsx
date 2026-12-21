import { ArrowRight, Check, Clock, FileText, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { PageHeader } from "../components/Shell";
import { Button, Card, DemoKeyBadge, EmptyState, Field, Modal, Pill, RoleNote, Skeleton, type Tone } from "../components/ui";
import { api, errorText, type Jar, type OverrideRequest, type SigningRequest } from "../lib/api";
import { decrypt, encryptForJar, encryptNote } from "../lib/crypto";
import { formatCountdown, formatTime, parseAmount } from "../lib/format";
import { defaultCategory, jarLabel, jarMoney, jarName } from "../lib/jars";
import { JarGlyph, JarVessel } from "../components/JarVessel";
import { useApp, useNow } from "../lib/store";

const STATUS_TONE: Record<OverrideRequest["status"], Tone> = {
  Pending: "pending",
  Approved: "verified",
  Declined: "blocked",
  Expired: "neutral",
};

// ----- Request form (Family) ------------------------------------------------------

function RequestForm() {
  const { state, act, notify, config, canSign } = useApp();
  const money = jarMoney(state);
  const jars = state?.jars ?? [];
  const [source, setSource] = useState(jars.find((j) => j.tier === "Emergency")?.id ?? jars[0]?.id ?? 1);
  const [target, setTarget] = useState(jars.find((j) => j.kind === "Utilities")?.id ?? jars[1]?.id ?? 2);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [bill, setBill] = useState<File | null>(null);
  const [step, setStep] = useState<string | null>(null);
  // Jars arrive asynchronously: pick Emergency -> Utilities once they do.
  const jarsReady = jars.length > 0;
  useEffect(() => {
    if (!jarsReady) return;
    setSource(jars.find((j) => j.tier === "Emergency")?.id ?? jars[0]!.id);
    setTarget(jars.find((j) => j.kind === "Utilities")?.id ?? jars[1]?.id ?? jars[0]!.id);
  }, [jarsReady]);
  const units = parseAmount(amount);
  const sourceJar = jars.find((j) => j.id === source);
  const targetJar = jars.find((j) => j.id === target);
  const valid = units !== null && units > 0n && source !== target && note.trim().length > 0;

  const submit = async () => {
    if (!valid || !units) return;
    try {
      setStep("Encrypting note…");
      const encryptedNote = await encryptNote(source, note.trim());
      await api.putNote(encryptedNote.ciphertext, encryptedNote.hash);

      let billHash: string | null = null;
      if (bill) {
        setStep("Encrypting bill…");
        const encryptedBill = await encryptForJar(source, bill);
        await api.uploadReceipt(encryptedBill.ciphertext, encryptedBill.hash, {
          jarId: source,
          category: defaultCategory(sourceJar?.kind ?? ""),
          amountHint: units.toString(),
        });
        setStep("Recording bill hash…");
        const recorded = await act(
          "record_receipt",
          { jarId: source, hash: encryptedBill.hash, amountHint: units.toString(), category: defaultCategory(sourceJar?.kind ?? ""), replacesHash: null },
          "Bill hash recorded on-chain",
        );
        if (!recorded) return;
        await api.markOnchain(encryptedBill.hash, recorded.hash);
        billHash = encryptedBill.hash;
      }

      setStep("Submitting request…");
      const done = await act(
        "request_override",
        { sourceJarId: source, targetJarId: target, amount: units.toString(), noteHash: encryptedNote.hash, billReceiptHash: billHash },
        `Override requested: ${money.format(parseAmount(amount) ?? 0n)} ${jarName(jars, source)} → ${jarName(jars, target)}`,
      );
      if (done) {
        setAmount("");
        setNote("");
        setBill(null);
      }
    } catch (error) {
      notify({ tone: "blocked", title: "Request failed", detail: errorText(error) });
    } finally {
      setStep(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-3">
        <Field label="From jar">
          <select className="field" value={source} onChange={(e) => setSource(Number(e.target.value))}>
            {jars.map((jar) => <option key={jar.id} value={jar.id}>{jarLabel(jar.kind)} · {jar.tier}</option>)}
          </select>
        </Field>
        <ArrowRight className="mb-2.5 size-4 text-fg-3" />
        <Field label="To jar">
          <select className="field" value={target} onChange={(e) => setTarget(Number(e.target.value))}>
            {jars.map((jar) => <option key={jar.id} value={jar.id}>{jarLabel(jar.kind)}</option>)}
          </select>
        </Field>
      </div>
      <Field label={`Amount (${money.fieldLabel})`} hint={sourceJar && `Available ${money.format(sourceJar.balance)}`}>
        <input className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      {sourceJar && targetJar && source !== target && <PourPreview from={sourceJar} to={targetJar} amount={units ?? 0n} />}
      <Field label="Why is this needed?" hint="Encrypted in your browser; only its SHA-256 goes on-chain.">
        <textarea className="field h-20 py-2" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <Field label="Attach bill (optional)">
        <input
          type="file"
          accept="image/*,application/pdf"
          onChange={(e) => setBill(e.target.files?.[0] ?? null)}
          className="block w-full text-[13px] text-fg-2 file:mr-3 file:h-8 file:rounded-md file:border file:border-line file:bg-elevated file:px-3 file:text-fg"
        />
      </Field>
      {sourceJar && (
        <p className="text-xs text-fg-3">
          {sourceJar.tier === "Emergency"
            ? "Emergency jar: the OFW sender, or both family co-signers together, can approve within the monthly fast-lane cap."
            : `${sourceJar.tier} jar: needs the OFW sender's approval.`}{" "}
          Requests expire after 48 hours and run once without changing recurring splits.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DemoKeyBadge />
        <Button variant="primary" busy={step !== null} disabled={!valid || !canSign} onClick={submit}>
          {step ?? "Send request"}
        </Button>
      </div>
    </div>
  );
}

// ----- Detail (decrypted note + bill) ----------------------------------------------

function DetailModal({ request, onClose }: { request: OverrideRequest; onClose: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const [bill, setBill] = useState<{ url: string; type: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let url: string | null = null;
    (async () => {
      try {
        if (request.noteHash) {
          const { data } = await decrypt(request.noteHash, await api.getNote(request.noteHash));
          setNote(new TextDecoder().decode(data));
        }
        if (request.billReceiptHash) {
          const { header, data } = await decrypt(request.billReceiptHash, await api.receiptBlob(request.billReceiptHash));
          url = URL.createObjectURL(new Blob([data as BlobPart], { type: header.type }));
          setBill({ url, type: header.type, name: header.name });
        }
      } catch (err) {
        setError(errorText(err));
      }
    })();
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [request]);

  return (
    <Modal open onClose={onClose} title={`Override #${request.id}`} width="max-w-xl">
      <div className="space-y-4 text-[13px]">
        <div>
          <p className="label">Note (decrypted locally)</p>
          <p className="rounded-lg border border-line bg-elevated p-3 whitespace-pre-wrap text-fg">{note ?? (error ? "—" : "Decrypting…")}</p>
        </div>
        {request.billReceiptHash && (
          <div>
            <p className="label">Attached bill</p>
            {bill ? (
              bill.type.startsWith("image/") ? (
                <img src={bill.url} alt={bill.name} className="max-h-80 rounded-lg border border-line" />
              ) : (
                <iframe src={bill.url} title={bill.name} className="h-80 w-full rounded-lg border border-line" />
              )
            ) : (
              <Skeleton className="h-40 w-full" />
            )}
          </div>
        )}
        {error && <p className="text-pending">{error}</p>}
      </div>
    </Modal>
  );
}

// ----- Queue ----------------------------------------------------------------------------

/** Shows the one-time move as liquid leaving one jar and landing in another. */
function PourPreview({ from, to, amount }: { from: Jar; to: Jar; amount: bigint }) {
  const { state } = useApp();
  const money = jarMoney(state);
  const fromBefore = BigInt(from.balance);
  const moved = amount > fromBefore ? fromBefore : amount;
  const fromAfter = fromBefore - moved;
  const toBefore = BigInt(to.balance);
  const toAfter = toBefore + moved;
  const scale = [fromBefore, toAfter, 1n].reduce((m, v) => (v > m ? v : m));
  const level = (v: bigint) => (Number((v * 10_000n) / scale) / 10_000) * 0.85;
  const short = amount > fromBefore;
  const side = (jar: Jar, before: bigint, after: bigint) => (
    <div className="flex flex-col items-center text-center">
      <JarVessel fill={level(after)} tier={jar.tier} width={56} />
      <span className="mt-2 text-label text-fg">{jarLabel(jar.kind)}</span>
      <span className="num text-cell text-fg-3">
        {money.format(before)} → <span className="text-fg">{money.format(after)}</span>
      </span>
    </div>
  );
  return (
    <div className="rounded-lg border border-line bg-canvas/40 px-4 py-4">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        {side(from, fromBefore, fromAfter)}
        <div className="flex flex-col items-center gap-1 text-fg-3">
          <span className={`num text-label ${short ? "text-blocked" : "text-amber"}`}>{money.format(moved)}</span>
          <ArrowRight className="size-4" />
          <span className="text-caption">once</span>
        </div>
        {side(to, toBefore, toAfter)}
      </div>
      <p className={`mt-3 text-center text-caption ${short ? "text-blocked" : "text-fg-3"}`}>
        {short ? `Only ${money.format(fromBefore)} is in ${jarLabel(from.kind)}.` : "A one-time move. Monthly splits and limits stay as they are."}
      </p>
    </div>
  );
}

function QueueRow({ request }: { request: OverrideRequest }) {
  const { role, state, act, config, canSign } = useApp();
  const now = useNow(1000);
  const [busy, setBusy] = useState<string | null>(null);
  const [detail, setDetail] = useState(false);
  const source = state?.jars.find((j) => j.id === request.sourceJarId);
  const left = request.expiresTs - now;
  const pending = request.status === "Pending" && left > 0;
  const cosignerCanApprove = source?.tier === "Emergency";

  const run = async (key: string, method: string, success: string) => {
    setBusy(key);
    await act(method, { overrideId: request.id }, success);
    setBusy(null);
  };

  return (
    <li className="flex flex-col gap-4 px-6 py-4 lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="num text-fg-3">#{request.id}</span>
          <span className="num font-medium">{jarMoney(state).format(request.amount)}</span>
          <span className="inline-flex items-center gap-1.5 text-fg-2">
            <JarGlyph size={14} tier={state?.jars.find((j) => j.id === request.sourceJarId)?.tier} />
            {jarName(state?.jars, request.sourceJarId)}
          </span>
          <ArrowRight className="size-3.5 text-fg-3" />
          <span className="inline-flex items-center gap-1.5 text-fg-2">
            <JarGlyph size={14} tier={state?.jars.find((j) => j.id === request.targetJarId)?.tier} />
            {jarName(state?.jars, request.targetJarId)}
          </span>
          <Pill tone={request.status === "Pending" && left <= 0 ? "neutral" : STATUS_TONE[request.status]} dot>
            {request.status === "Pending" && left <= 0 ? "Expired (awaiting keeper)" : request.status}
          </Pill>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-3">
          <span>Requested <span className="num">{formatTime(request.createdTs)}</span></span>
          {request.status === "Pending" && (
            <span className={`num inline-flex items-center gap-1 ${left < 6 * 3600 ? "text-pending" : ""}`}>
              <Clock className="size-3" /> {formatCountdown(left)} left
            </span>
          )}
          {request.billReceiptHash && <span className="inline-flex items-center gap-1"><FileText className="size-3" /> bill attached</span>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" onClick={() => setDetail(true)}>Details</Button>
        {pending && role === "ofw" && (
          <>
            <Button size="sm" variant="danger" busy={busy === "decline"} disabled={busy !== null || !canSign} onClick={() => run("decline", "decline_override", `Override #${request.id} declined`)}>
              <X className="size-3.5" /> No
            </Button>
            <Button size="sm" variant="action" busy={busy === "approve"} disabled={busy !== null || !canSign} onClick={() => run("approve", "approve_override", `Override #${request.id} approved — executed once`)}>
              <Check className="size-3.5" /> Yes, move it once
            </Button>
          </>
        )}
        {pending && role === "cosigner" && cosignerCanApprove && (
          <>
            <Button size="sm" variant="danger" busy={busy === "decline"} disabled={busy !== null || !canSign} onClick={() => run("decline", "decline_override", `Override #${request.id} declined`)}>
              <X className="size-3.5" /> No
            </Button>
            <Button size="sm" variant="action" busy={busy === "approve"} disabled={busy !== null || !canSign} onClick={() => run("approve", "approve_override", `Override #${request.id} approved 2-of-2`)}>
              <Check className="size-3.5" /> Yes (both co-signers)
            </Button>
          </>
        )}
        {pending && role === "cosigner" && !cosignerCanApprove && <span className="text-xs text-fg-3">Needs the OFW sender ({source?.tier} jar)</span>}
      </div>
      {detail && <DetailModal request={request} onClose={() => setDetail(false)} />}
    </li>
  );
}

/** Approvals another co-signer started that still need my signature. */
function WaitingForMe() {
  const { household, account, cosign, state } = useApp();
  const [requests, setRequests] = useState<SigningRequest[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const vaultId = household?.vaultId;

  useEffect(() => {
    if (!vaultId) return;
    let live = true;
    const load = () => api.txPending(vaultId).then((r) => live && setRequests(r.requests), () => undefined);
    void load();
    const timer = window.setInterval(load, 10_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [vaultId, state?.fetchedAt]);

  const mine = requests.filter((r) => r.entries.some((e) => e.address === account?.address && !e.signed));
  const theirs = requests.filter((r) => r.createdBy === account?.address && !mine.includes(r));
  if (mine.length === 0 && theirs.length === 0) return null;
  return (
    <div className="space-y-2 border-b border-line bg-pending/5 px-6 py-4">
      {mine.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-cell text-fg-2">
            <span className="font-medium text-pending">Needs your signature: </span>
            {r.summary}
          </p>
          <Button
            size="sm"
            variant="action"
            busy={busy === r.id}
            disabled={busy !== null}
            onClick={async () => {
              setBusy(r.id);
              await cosign(r);
              setRequests((all) => all.filter((x) => x.id !== r.id));
              setBusy(null);
            }}
          >
            <Check className="size-3.5" /> Add my signature
          </Button>
        </div>
      ))}
      {theirs.map((r) => (
        <p key={r.id} className="text-cell text-fg-3">
          <Clock className="mr-1 inline size-3.5" /> Waiting for the other co-signer: {r.summary}
        </p>
      ))}
    </div>
  );
}

export function Overrides() {
  const { role, state, mode } = useApp();
  const overrides = state?.overrides;
  const pending = overrides?.filter((o) => o.status === "Pending") ?? [];

  return (
    <>
      <PageHeader
        title="Overrides"
        description="Something came up? The family can ask to move money from one jar to another, one time. The OFW sender says yes or no. Requests expire after 48 hours."
      />
      <div className="grid gap-5 xl:grid-cols-[1fr_1.3fr]">
        <Card title="Ask to move money">
          {role === "family" ? (
            <RequestForm />
          ) : (
            <RoleNote>
              {mode === "household" ? (
                "Family members ask to move money. Their requests show up here for you to answer."
              ) : (
                <>
                  Family members request overrides. Switch to <strong className="text-fg">Family Member</strong> to file one.
                </>
              )}
            </RoleNote>
          )}
        </Card>
        <Card
          title="Requests to answer"
          padded={false}
          action={<span className="text-label text-fg-3"><span className="num">{pending.length}</span> pending</span>}
        >
          {role === "cosigner" && mode === "demo" && (
            <div className="border-b border-line px-6 py-3 text-xs text-fg-3">
              Signing as both registered co-signers in one transaction (2-of-2), Emergency jar only.
            </div>
          )}
          {role === "cosigner" && mode === "household" && (
            <div className="border-b border-line px-6 py-3 text-xs text-fg-3">
              Emergency jar only. You say yes first, then the other co-signer adds their signature from their own phone.
            </div>
          )}
          {mode === "household" && <WaitingForMe />}
          {!overrides ? (
            <div className="space-y-3 p-6">{[0, 1].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
          ) : overrides.length === 0 ? (
            <EmptyState icon={<ShieldCheck className="size-4" />} title="No requests">
              Requests from the family show here with a 48-hour countdown.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-line">{overrides.map((o) => <QueueRow key={o.id} request={o} />)}</ul>
          )}
        </Card>
      </div>
    </>
  );
}
