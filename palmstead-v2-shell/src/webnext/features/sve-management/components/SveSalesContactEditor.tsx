"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { getSupabaseClient } from "../../../data/client";
import { sveSalesCapabilityPattern } from "../../../data/sveClient";
import { APP_ORIGIN } from "../../../shared/lib/appOrigin";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
type Choice = { id: string; displayName: string; staffKey: string };
type Choices =
  | { status: "off" }
  | { status: "not_eligible" }
  | { status: "ready"; staff: Choice[]; selectedId: string | null };

function parseChoices(value: unknown): Choices {
  if (!value || typeof value !== "object") throw new Error("Invalid response");
  const row = value as Record<string, unknown>;
  if (row.status === "off") return { status: "off" };
  if (row.status === "not_eligible") return { status: "not_eligible" };
  if (row.status !== "ready" || !Array.isArray(row.staff)) throw new Error("Invalid response");
  const staff = row.staff.map((entry: unknown) => {
    if (!entry || typeof entry !== "object") throw new Error("Invalid response");
    const e = entry as Record<string, unknown>;
    if (typeof e.id !== "string" || !uuid.test(e.id) || typeof e.displayName !== "string"
      || !e.displayName.trim() || typeof e.staffKey !== "string") throw new Error("Invalid response");
    return { id: e.id, displayName: e.displayName, staffKey: e.staffKey };
  });
  const selectedId = typeof row.selectedId === "string" ? row.selectedId : null;
  return { status: "ready", staff, selectedId };
}

export function SveSalesContactEditor({ inviteId, legacyToken, onClose }: {
  inviteId: string;
  legacyToken: string;
  onClose: () => void;
}) {
  const choices = useQuery({
    queryKey: ["sve-sales-contact-choices", inviteId],
    queryFn: async () => {
      const client = getSupabaseClient();
      if (!client) throw new Error("Unavailable");
      const { data, error } = await client.rpc("sve_sales_contact_choices", { p_invite_id: inviteId });
      if (error) throw error;
      return parseChoices(data);
    },
    retry: false,
    gcTime: 0,
  });
  const [staffId, setStaffId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const selection = staffId ?? (choices.data?.status === "ready" ? choices.data.selectedId ?? "" : "");

  async function confirm() {
    if (confirming || choices.data?.status !== "ready" || !choices.data.staff.some((staff) => staff.id === selection)) return;
    setConfirming(true);
    setSaveError(null);
    setLink(null);
    setCopied(false);
    try {
      const client = getSupabaseClient();
      if (!client) throw new Error("Unavailable");
      const { data, error } = await client.rpc("sve_confirm_sales_contact", {
        p_invite_id: inviteId,
        p_staff_profile_id: selection,
      });
      if (error || data?.status !== "confirmed" || typeof data.capability !== "string"
        || !sveSalesCapabilityPattern.test(data.capability)) throw new Error("Unavailable");
      const target = new URL(`/visit-feedback/${encodeURIComponent(legacyToken)}`, APP_ORIGIN);
      target.hash = `sales=${data.capability}`;
      setLink(target.href);
      await choices.refetch();
    } catch {
      setSaveError("Could not confirm the contact. Check that the invite is still open and the staff member is active.");
    } finally {
      setConfirming(false);
    }
  }

  return (
    <section aria-label="Confirm sales contact" className="mt-3 grid max-w-2xl gap-3 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Confirm sales contact</h3>
        <Button type="button" size="sm" variant="ghost" onClick={onClose} disabled={confirming}>Close</Button>
      </div>
      {choices.isPending ? <p role="status">Checking the invite…</p>
        : choices.isError ? <div role="alert" className="space-y-2">
          <p>Could not check the invite.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void choices.refetch()}>Retry</Button>
        </div>
        : choices.data.status === "off" ? <p>Private sales feedback is not enabled.</p>
        : choices.data.status === "not_eligible" ? <p>Sales feedback needs an open invite for a confirmed visit tied to an active client record.</p>
        : <>
          <p className="text-muted-foreground">Choose the person who actually worked with this client, not necessarily the visit host or invite sender. Saving creates a new private link and replaces any previous sales feedback link.</p>
          <label className="grid gap-1.5">
            Sales contact
            <select value={selection} disabled={confirming} onChange={(event) => setStaffId(event.target.value)}
              className="min-w-0 rounded-md border bg-background px-2 py-1.5">
              <option value="">Select an active staff member</option>
              {choices.data.staff.map(({ id, displayName, staffKey }) => <option key={id} value={id}>{displayName} ({staffKey})</option>)}
            </select>
          </label>
          <Button type="button" size="sm" className="justify-self-start"
            disabled={confirming || !choices.data.staff.some((staff) => staff.id === selection)}
            onClick={() => void confirm()}>{confirming ? "Confirming…" : "Confirm and create private link"}</Button>
        </>
      }
      {saveError && <p role="alert" className="text-destructive">{saveError}</p>}
      {link && <div className="grid gap-2 border-t pt-3">
        <p role="status">Contact confirmed. Nothing was sent. Share this link only with the intended customer.</p>
        <label className="grid gap-1.5">
          Private customer feedback link
          <input readOnly value={link} onFocus={(event) => event.currentTarget.select()}
            className="min-w-0 rounded-md border bg-background px-2 py-1.5 text-xs" />
        </label>
        <Button type="button" size="sm" variant="outline" className="justify-self-start"
          onClick={async () => {
            try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); }
          }}>{copied ? "Copied" : "Copy private link"}</Button>
      </div>}
    </section>
  );
}
