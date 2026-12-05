"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";

type ReviewReport = {
  duty_date: string;
  site: string;
  storage_path: string | null;
  private_duty_id?: string | null;
  private_archive_id?: string | null;
};
const reportKey = (report: ReviewReport) => report.private_archive_id ?? report.storage_path ?? "";

export function useCompLeaveReviewReports(scope: string | undefined, requestId: string | undefined) {
  return useQuery({
    queryKey: ["siteDutyCompReviewReports", scope, requestId],
    enabled: Boolean(scope && requestId),
    staleTime: 0,
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("get_site_visit_comp_request_reports", {
        p_request_id: requestId,
      });
      // An incomplete result must never be treated as a legacy request.
      if (error || !Array.isArray(data) || ![0, 2].includes(data.length)) {
        throw new Error("Could not verify the attached reports.");
      }
      return data as ReviewReport[];
    },
  });
}

export function CompLeaveReviewReports({
  reports,
}: {
  reports: readonly ReviewReport[];
}) {
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState(false);
  async function download(report: ReviewReport) {
    if (downloading) return;
    setDownloading(reportKey(report));
    setError(false);
    try {
      let pdf: Blob;
      if (report.private_duty_id && report.private_archive_id) {
        const { data, error: failure } = await requireSupabase().rpc("site_visit_get_assigned_report", {
          p_duty_id: report.private_duty_id,
        });
        if (failure || !data || data.archiveId !== report.private_archive_id) throw new Error("Report unavailable");
        const { makeAssignedDutyReportPdf } = await import("../lib/assignedDutyReport");
        pdf = makeAssignedDutyReportPdf(data).output("blob");
      } else {
        if (!report.storage_path) throw new Error("Report unavailable");
        const { data, error: failure } = await requireSupabase().storage.from("sve-reports").download(report.storage_path);
        if (failure || !data?.size) throw new Error("Report unavailable");
        pdf = data;
      }
      const url = URL.createObjectURL(pdf);
      const link = document.createElement("a");
      link.href = url;
      link.download = `site-visit-experience-${report.duty_date}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError(true);
    } finally {
      setDownloading(null);
    }
  }
  if (!reports.length) return <p>This request predates the report requirement. Review it using the earlier leave process.</p>;
  return (
    <section aria-label="Attached Site Visit Experience reports">
      <p>Review both reports before approving.</p>
      <ul className="mt-2 grid gap-2">
        {reports.map((report) => (
          <li key={reportKey(report)} className="grid gap-1 rounded-md border px-3 py-2">
            <span>{report.duty_date} · {report.site}</span>
            <button type="button" className="justify-self-start text-primary underline" disabled={!!downloading} onClick={() => void download(report)}>
              {downloading === reportKey(report) ? "Downloading…" : `Download report for ${report.duty_date}`}
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert">The report could not be downloaded. Try again before approving.</p>}
    </section>
  );
}

type Attestation = { duty_id: string; report_id: string; duty_date: string; site: string };

export function CompLeaveReportVerification({ scope }: { scope: string }) {
  const [candidate, setCandidate] = useState<Attestation | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const queue = useQuery({
    queryKey: ["siteDutyCompAttestationQueue", scope],
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("list_site_visit_comp_attestation_candidates");
      if (error || !Array.isArray(data)) throw new Error("Could not load completed reports.");
      return data as Attestation[];
    },
  });

  async function verify() {
    if (!candidate || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const { error } = await requireSupabase().rpc("site_visit_attest_comp_report", {
        p_duty_id: candidate.duty_id,
        p_report_id: candidate.report_id,
      });
      if (error) throw error;
      setCandidate(null);
      setMessage("Experience report verified for this duty.");
      await queue.refetch();
    } catch {
      setMessage("This report could not be verified. Reload the queue and review the archived report before retrying.");
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Verify completed Experience reports" className="mt-4 grid gap-2 rounded-md border p-3">
    <h3 className="font-medium">Verify completed Experience reports</h3>
    <p className="text-sm text-muted-foreground">Review the archived report before confirming which duty it covers.</p>
    {message && <p role="status">{message}</p>}
    {queue.isPending ? <p role="status">Loading reports…</p>
      : queue.isError ? <p role="alert">Reports could not be loaded. <button type="button" className="underline" onClick={() => void queue.refetch()}>Retry</button></p>
      : !queue.data.length ? <p>No unambiguous completed reports awaiting verification.</p>
      : <ul className="grid gap-2">{queue.data.map((row) =>
        <li key={row.duty_id} className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2">
          <span>{row.duty_date} · {row.site}</span>
          <a className="text-primary underline" href={`/dashboard/site-visits/experience/reports?date=${encodeURIComponent(row.duty_date)}`} target="_blank" rel="noopener noreferrer">Review day report</a>
          <button type="button" className="text-primary underline" disabled={busy} onClick={() => { setCandidate(row); setMessage(""); }}>
            Select for verification
          </button>
        </li>)}</ul>}
    {candidate && <div className="grid gap-2" role="group" aria-label="Confirm report verification">
      <p>Confirm the archived report belongs to the completed duty at {candidate.site} on {candidate.duty_date}.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="text-primary underline" disabled={busy} onClick={() => void verify()}>Confirm verified report</button>
        <button type="button" className="underline" disabled={busy} onClick={() => setCandidate(null)}>Cancel verification</button>
      </div>
    </div>}
  </section>;
}
