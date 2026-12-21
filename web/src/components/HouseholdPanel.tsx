// Who is in this household, invite links (with QR) for family and co-signers,
// and the OFW's one-tap "make these two the emergency co-signers".

import { QRCodeSVG } from "qrcode.react";
import { Fingerprint, ShieldCheck, UserPlus, UserRound, Users } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../lib/api";
import { useApp } from "../lib/store";
import { ROLE_NAME } from "./AccountChip";
import { Address, Button, Card, CopyButton, Modal, Pill } from "./ui";

export function HouseholdPanel() {
  const { household, members, account, state, act, notify, reloadMembers } = useApp();
  const [invite, setInvite] = useState<{ url: string; role: "family" | "cosigner"; expiresAt: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!household) return null;
  const isOfw = household.role === "ofw";
  const cosigners = members.filter((m) => m.role === "cosigner");
  const onChain = new Set(state?.cosigners ?? []);
  const cosignersSynced = cosigners.length === 2 && cosigners.every((c) => onChain.has(c.address)) && onChain.size === 2;

  const makeInvite = async (role: "family" | "cosigner") => {
    setBusy(role);
    try {
      const res = await api.createInvite(household.vaultId, role);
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
          <div className="flex gap-2">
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

      <Modal open={invite !== null} onClose={() => setInvite(null)} title={invite?.role === "cosigner" ? "Invite a co-signer" : "Invite a family member"} width="max-w-sm">
        {invite && (
          <div className="space-y-4 text-center">
            <div className="mx-auto w-fit rounded-xl bg-white p-3">
              <QRCodeSVG value={invite.url} size={184} />
            </div>
            <p className="text-cell text-fg-2">
              They scan this or open the link, make their own account, and join <strong className="text-fg">{household.name}</strong> as{" "}
              {invite.role === "cosigner" ? "a co-signer" : "a family member"}.
            </p>
            <div className="flex items-center gap-2 rounded-lg border border-line bg-elevated px-3 py-2">
              <span className="mono min-w-0 flex-1 truncate text-left text-caption text-fg-2">{invite.url}</span>
              <CopyButton value={invite.url} label="Copy link" />
            </div>
            <p className="text-caption text-fg-3">Works once. Expires in 7 days.</p>
          </div>
        )}
      </Modal>
    </Card>
  );
}
