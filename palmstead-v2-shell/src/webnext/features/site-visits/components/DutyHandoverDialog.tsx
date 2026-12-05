"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireSupabase } from "@/lib/supabase.client";
import type { RosterPreviewRow } from "../lib/dutyRosterPreview";

type Handover = { duty_id: string; revision: number; manager_name: string; options: { id: string; name: string }[] };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function readHandover(data: unknown): Handover | null {
  if (data === null) return null;
  const row = data as Partial<Handover> | undefined;
  if (!row || !uuid.test(row.duty_id ?? "") || !Number.isSafeInteger(row.revision) ||
    typeof row.manager_name !== "string" || !Array.isArray(row.options) ||
    !row.options.every(option => option && typeof option.id === "string" && uuid.test(option.id) && typeof option.name === "string")) {
    throw new Error("Could not verify replacement options.");
  }
  return row as Handover;
}

export function DutyHandoverDialog({ row, profileScope, date, onDone, onClose }: {
  row: RosterPreviewRow; profileScope: string; date: string; onDone: () => void; onClose: () => void;
}) {
  const [selected, setSelected] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const options = useQuery({
    queryKey: ["siteDuties", "handover", profileScope, row.duty_date, row.site, row.slot_time],
    gcTime: 0, retry: false,
    queryFn: async ({ signal }) => {
      const { data, error: loadError } = await requireSupabase().rpc("site_visit_get_handover_options", {
        p_date: row.duty_date, p_site: row.site, p_time: row.slot_time,
      }).abortSignal(signal);
      if (loadError) throw new Error("Could not load eligible replacements.");
      return readHandover(data);
    },
  });
  useEffect(() => {
    const panel = dialog.current;
    if (!panel || panel.open) return;
    panel.showModal();
    return () => { if (panel.open) panel.close(); };
  }, []);
  const canSubmit = options.isSuccess && !options.isFetching && !!options.data?.options.some(person => person.id === selected) && reason.trim().length >= 5;
  async function transfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !options.data || submitting.current) return;
    submitting.current = true;
    setBusy(true); setError("");
    try {
      const { data, error: commitError } = await requireSupabase().rpc("site_visit_handover_duty", {
        p_duty_id: options.data.duty_id, p_revision: options.data.revision, p_replacement: selected, p_reason: reason.trim(),
      });
      if (commitError || typeof data !== "string" || !uuid.test(data)) {
        const message = commitError?.code === "23514" ? "That manager is no longer available. Check the refreshed options."
          : commitError?.code === "40001" ? "The outing or assignment changed. Check the refreshed roster before trying again."
          : "Palmstead could not confirm the handover. Check the roster before retrying.";
        setError(message);
        setSelected("");
        await client.invalidateQueries({queryKey:["siteDuties"]});
        return;
      }
      await client.invalidateQueries({queryKey:["siteDuties"]});
      onDone();
    } catch {
      setError("Palmstead could not confirm the handover. Close this window and check the roster before retrying.");
      setSelected("");
      void client.invalidateQueries({queryKey:["siteDuties"]});
    } finally { submitting.current = false; setBusy(false); }
  }
  return <dialog ref={dialog} aria-labelledby="duty-handover-title"
    onCancel={(event) => { event.preventDefault(); if (!submitting.current) onClose(); }}
    className="m-auto max-h-[calc(100dvh-2rem)] w-[min(30rem,calc(100%-2rem))] max-w-full overflow-auto rounded-2xl border bg-card p-4 text-card-foreground shadow-xl backdrop:bg-black/50 sm:p-6">
    <form onSubmit={(event) => void transfer(event)} className="grid min-w-0 gap-4 [overflow-wrap:anywhere]">
      <div>
        <h2 id="duty-handover-title" className="flex items-start gap-2 text-xl font-semibold"><ArrowRightLeft aria-hidden="true" className="mt-1 size-4 shrink-0"/> Hand over duty</h2>
        <p className="mt-1 text-sm text-muted-foreground">{date} at {row.slot_time?.slice(0,5)} Ghana time · {row.site}</p>
        <p className="mt-2 text-sm">Only the assigned manager changes. The visit date, time, location and bookings stay the same.</p>
      </div>
      {(options.isPending || options.isFetching) ? <p role="status">Checking eligible managers…</p> :
        options.isError ? <div role="alert" className="grid gap-2">Could not verify available managers.<Button type="button" variant="outline" onClick={() => void options.refetch()}>Retry</Button></div> :
        !options.data ? <p role="status">This outing is no longer eligible for handover. Refresh the roster if its status changed.</p> :
        options.data.options.length === 0 ? <p role="status">No other active manager is free that day. The current assignment has not changed.</p> :
        <>
          <p className="text-sm">Currently assigned to <strong>{options.data.manager_name}</strong>.</p>
          <label className="grid min-w-0 gap-1 text-sm font-medium">Replacement manager
            <select required value={selected} disabled={busy} onChange={(event) => setSelected(event.target.value)} className="min-h-11 w-full min-w-0 rounded-lg border bg-background px-2">
              <option value="">Choose an available manager</option>
              {options.data.options.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-sm font-medium">Reason for handover
            <textarea required minLength={5} maxLength={500} rows={3} disabled={busy} value={reason} onChange={(event) => setReason(event.target.value)}
              placeholder="Give a brief operational reason. Avoid personal details." className="w-full rounded-lg border bg-background p-2"/>
          </label>
        </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Close</Button>
        <Button type="submit" disabled={!canSubmit || busy}>{busy ? "Transferring…" : "Confirm handover"}</Button>
      </div>
    </form>
  </dialog>;
}
