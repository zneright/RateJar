// Who is in this household, invite links (with QR) for family and co-signers,
// and the OFW's one-tap "make these two the emergency co-signers".

import { QRCodeSVG } from "qrcode.react";
import { Fingerprint, Mail, Share2, ShieldCheck, UserPlus, UserRound, Users } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../lib/api";
import { useApp } from "../lib/store";
import { ROLE_NAME } from "./AccountChip";
import { Address, Button, Card, CopyButton, Modal, Pill } from "./ui";

type Invite = { url: string; role: "family" | "cosigner"; expiresAt: number };

const ROLE_CAN: Record<Invite["role"], string> = {
  family: "see our jars, spend from them, upload receipts, and ask me to move money when a bill comes up",
  cosigner: "together with one other co-signer, OK urgent money from the Emergency jar when I can't be reached",
};

/** The invite message, written for someone who has never used RateJar. */
function inviteMessage(invite: Invite, householdName: string, senderName: string | null, recipient: string) {
  const expires = new Date(invite.expiresAt * 1000).toLocaleDateString("en-PH", { month: "long", day: "numeric" });
  const subject = `${senderName ?? "Your family"} invited you to ${householdName} on RateJar`;
  const body = [
    `Hi${recipient.trim() ? ` ${recipient.trim()}` : ""},`,
    "",
    "I'm using RateJar to send money home. It waits until the peso rate is good, then splits the padala into our family's jars (groceries, school, bills, emergencies).",
    "",
    `I added you as ${invite.role === "cosigner" ? "a co-signer" : "a family member"}. You'll be able to ${ROLE_CAN[invite.role]}.`,
    "",
    "To join (about one minute):",
    `1. Open this link on your phone: ${invite.url}`,
    "2. Tap \u201cCreate my account\u201d. No password, and no app to install.",
    "3. Type your first name and tap Join.",
    "",
    `The link works once and expires on ${expires}.`,
    "",
    "RateJar runs on Stellar Testnet, so it's test money only for now.",
    senderName ? `\n${senderName}` : "",
  ].join("\n");
  return { subject, body };
}

function InviteModal({ invite, householdName, senderName, onClose }: { invite: Invite | null; householdName: string; senderName: string | null; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [recipient, setRecipient] = useState("");
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const message = invite ? inviteMessage(invite, householdName, senderName, recipient) : null;
  const mailto = message
    ? `mailto:${encodeURIComponent(email.trim())}?subject=${encodeURIComponent(message.subject)}&body=${encodeURIComponent(message.body)}`
    : "#";

  return (
    <Modal
      open={invite !== null}
      onClose={() => {
        setEmail("");
        setRecipient("");
        onClose();
      }}
      title={invite?.role === "cosigner" ? "Invite a co-signer" : "Invite a family member"}
      width="max-w-md"
    >
      {invite && message && (
        <div className="space-y-5">
          <p className="text-cell text-fg-2">
            Send this link to the person you want in <strong className="text-fg">{householdName}</strong>. They open it, make their own account in one tap,
            and join as {invite.role === "cosigner" ? "a co-signer" : "a family member"}. Nobody shares a password.
          </p>

          <section className="space-y-3 rounded-lg border border-line p-4">
            <p className="flex items-center gap-2 text-card-title">
              <Mail className="size-4 text-brand-bright" aria-hidden /> Send by email
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="label">Their first name (optional)</span>
                <input className="field" name="invite-name" autoComplete="off" placeholder="e.g. Ana…" maxLength={40} value={recipient} onChange={(e) => setRecipient(e.target.value)} />
              </label>
              <label className="block">
                <span className="label">Their email</span>
                <input
                  className="field"
                  type="email"
                  name="invite-email"
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="email"
                  placeholder="ana@example.com…"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
            </div>
            <a
              href={mailto}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-action px-4 text-sm font-medium text-on-action transition-colors hover:bg-action-hover sm:h-[38px]"
            >
              <Mail className="size-4" aria-hidden /> Open my email app
            </a>
            <p className="text-caption text-fg-3">
              Opens your own email app with the invite written for you. RateJar doesn't send or keep their email address.
            </p>
          </section>

          <div className="grid gap-2 sm:grid-cols-2">
            {canShare && (
              <Button
                onClick={() => void navigator.share({ title: message.subject, text: message.body }).catch(() => undefined)}
              >
                <Share2 className="size-4" aria-hidden /> Share (Messenger, Viber, SMS…)
              </Button>
            )}
            <div className={`flex items-center gap-2 rounded-lg border border-line bg-elevated px-3 py-1.5 ${canShare ? "" : "sm:col-span-2"}`}>
              <span className="mono min-w-0 flex-1 truncate text-left text-caption text-fg-2">{invite.url}</span>
              <CopyButton value={invite.url} label="Copy invite link" />
            </div>
          </div>

          <details className="group rounded-lg border border-line">
            <summary className="cursor-pointer list-none px-4 py-3 text-cell font-medium text-fg-2 hover:text-fg">Show QR code (they scan it with their phone camera)</summary>
            <div className="px-4 pb-4">
              <div className="mx-auto w-fit rounded-xl bg-white p-3">
                <QRCodeSVG value={invite.url} size={184} />
              </div>
            </div>
          </details>

          <p className="text-caption text-fg-3">The link works once and expires in 7 days. Make a new one for each person.</p>
        </div>
      )}
    </Modal>
  );
}

export function HouseholdPanel() {
  const { household, members, account, state, act, notify, reloadMembers, profile } = useApp();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!household) return null;
  const isOfw = household.role === "ofw";
  const cosigners = members.filter((m) => m.role === "cosigner");
  const onChain = new Set(state?.cosigners ?? []);
  const cosignersSynced = cosigners.length === 2 && cosigners.every((c) => onChain.has(c.address)) && onChain.size === 2;

  const makeInvite = async (role: "family" | "cosigner") => {
    setBusy(role);
    try {
      const res = await api.createInvite(household.vaultId, role, role === "family" ? household.familyId : undefined);
      setInvite({ url: `${window.location.origin}${res.path}`, role, expiresAt: res.expiresAt });
    } catch (error) {
      notify({ tone: "blocked", title: "Couldn't make an invite", detail: errorText(error) });
    } finally {
      setBusy(null);
    }
  };

  const registerCosigners = async () => {
    setBusy("cosigners");
    await act(
      "set_emergency_cosigners",
      { cosigners: cosigners.map((c) => c.address) },
      "Emergency co-signers saved on-chain",
    );
    await reloadMembers();
    setBusy(null);
  };

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Users className="size-4 text-fg-3" /> {household.name}
        </span>
      }
      action={
        isOfw && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" busy={busy === "family"} onClick={() => makeInvite("family")}>
              <UserPlus className="size-3.5" /> Invite family
            </Button>
            <Button size="sm" variant="ghost" busy={busy === "cosigner"} onClick={() => makeInvite("cosigner")}>
              <ShieldCheck className="size-3.5" /> Invite co-signer
            </Button>
          </div>
        )
      }
    >
      <ul className="divide-y divide-line">
        {members.map((m) => (
          <li key={m.address} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-elevated text-fg-2">
              {m.kind === "passkey" ? <Fingerprint className="size-4" /> : <UserRound className="size-4" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-cell text-fg">
                {m.name || "No name yet"}
                {m.address === account?.address && <span className="text-fg-3"> (you)</span>}
              </p>
              <Address value={m.address} head={4} tail={4} />
            </div>
            <Pill tone={m.role === "ofw" ? "action" : m.role === "cosigner" ? "pending" : "neutral"}>{ROLE_NAME[m.role]}</Pill>
            {m.role === "cosigner" && onChain.has(m.address) && <Pill tone="verified">On-chain</Pill>}
          </li>
        ))}
      </ul>

      <details className="mt-4 rounded-lg border border-line">
        <summary className="cursor-pointer list-none px-4 py-3 text-cell font-medium text-fg-2 hover:text-fg">What each role can do</summary>
        <dl className="space-y-3 px-4 pb-4 text-cell">
          <div>
            <dt className="font-medium text-fg">OFW Sender (you, if you made this family)</dt>
            <dd className="text-fg-2">Sends money at a target rate, sets up jars and the split, invites people, answers requests, and can freeze the vault.</dd>
          </div>
          <div>
            <dt className="font-medium text-fg">Family Member</dt>
            <dd className="text-fg-2">Sees the jars, spends from the jar they're the payout person for, uploads receipts, and asks to move money for a real bill.</dd>
          </div>
          <div>
            <dt className="font-medium text-fg">Co-Signer (invite exactly two)</dt>
            <dd className="text-fg-2">
              Together, the two can release money from an Emergency jar fast, up to the monthly limit, when the sender can't be reached. Co-signers are set on your
              vault, so they cover all your families.
            </dd>
          </div>
        </dl>
      </details>

      {members.length < 2 && (
        <p className="mt-4 rounded-lg border border-line bg-elevated px-4 py-3 text-cell text-fg-2">
          {isOfw
            ? "Just you so far. Invite your family: they open the link on their own phone and make their own account."
            : "Waiting for the rest of the family to join."}
        </p>
      )}

      {isOfw && cosigners.length > 0 && !cosignersSynced && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-pending/30 bg-pending/5 px-4 py-3">
          <p className="text-cell text-fg-2">
            {cosigners.length === 2
              ? "Two co-signers have joined. Save them on-chain so together they can OK urgent Emergency moves."
              : "The Emergency fast lane needs exactly two co-signers. Invite one more."}
          </p>
          {cosigners.length === 2 && (
            <Button size="sm" variant="action" busy={busy === "cosigners"} onClick={registerCosigners}>
              Save co-signers
            </Button>
          )}
        </div>
      )}

      <InviteModal invite={invite} householdName={household.name} senderName={profile?.name ?? null} onClose={() => setInvite(null)} />
    </Card>
  );
}
