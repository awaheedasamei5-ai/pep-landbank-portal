"use client";
import { useId, useRef, useState } from "react";
import { ChevronDown, Eye, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CASH_PLOT_SIZES, isCashPlotSize } from "../../../shared/lib/plotSizeCatalog";
import { useConfig } from "../../manager/hooks/useConfigSettings";
import { useCanAdministerContracts } from "../hooks/useContractRequests";
import { contractClauseOptions, prepareGroupContractPdf } from "../lib/contractPdf";
import type { ContractClauseOverrides } from "../lib/contractClauseOverrides";
import { ContractPdfPreview, type PdfReviewProgress } from "./ContractPdfPreview";
import { MAX_GROUP_PLOTS, MAX_MEMBERS_PER_PLOT, type GroupMember, type PlotPurchase } from "../lib/contractGroupPurchase";

type Row = PlotPurchase & { key: number };
const groupFilename = "Nova-Royale-Enclave-Group-Contract.pdf";
const blankMember = (): GroupMember => ({ name: "", ghanaCard: "" });
const blankRow = (key: number): Row => ({ key, plot: "", address: "", members: [blankMember()] });

export function GroupPurchaseForm() {
  const { data: config } = useConfig();
  const prefix = useId();
  const errorRef = useRef<HTMLParagraphElement>(null);
  const purchaserCount = (plots: Row[]) => plots.reduce((total, plot) => total + plot.members.length, 0);
  const [rows, setRows] = useState<Row[]>(() => [blankRow(1)]);
  const [nextKey, setNextKey] = useState(2);
  const [representative, setRepresentative] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [surveyPlanNumber, setSurveyPlanNumber] = useState("");
  const [totalAcres, setAcres] = useState("");
  const [agreedPrice, setPrice] = useState("");
  const [contactPhone, setPhone] = useState("");
  const [contactEmail, setEmail] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const isPreparing = useRef(false);
  const [preview, setPreview] = useState<{ key: string; bytes: Uint8Array; progress?: PdfReviewProgress } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const canEditClauses = useCanAdministerContracts();
  const [clauseId, setClauseId] = useState("");
  const [clauseSearch, setClauseSearch] = useState("");
  const [clauseOverrides, setClauseOverrides] = useState<ContractClauseOverrides>({});
  const clauseOptions = canEditClauses && config ? contractClauseOptions("nova-royal", config, true) : [];
  const activeClause = clauseOptions.find((option) => option.id === clauseId);
  const matchingClauses = clauseOptions.filter((option) => {
    const query = clauseSearch.trim().toLowerCase();
    return !query || `${option.group} ${option.marker} ${option.text}`.toLowerCase().includes(query) || option.id === clauseId;
  });

  const update = (key: number, fn: (row: Row) => Row) => {
    setRows(previous => previous.map(row => row.key === key ? fn(row) : row));
    setConfirmed(false);
  };
  const changeMember = (key: number, index: number, field: keyof GroupMember, value: string) => {
    update(key, row => ({ ...row, members: row.members.map((member, i) => i === index ? { ...member, [field]: value } : member) }));
  };
  const remove = () => { setRepresentative(""); setConfirmed(false); };

  const input = { groups: rows, representative, authorityConfirmed: confirmed, totalAcres, agreedPrice, contactPhone, contactEmail, surveyPlanNumber };
  const edits = canEditClauses ? clauseOverrides : undefined;
  const reviewKey = JSON.stringify([input, config, edits]);
  const currentReview = preview?.key === reviewKey ? preview : null;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!config || isPreparing.current) return;
    if (currentReview) {
      setPreviewOpen(true);
      return;
    }
    isPreparing.current = true;
    setError(""); setPending(true);
    try {
      const pdf = await prepareGroupContractPdf(input, config, edits);
      setPreview({ key: reviewKey, bytes: new Uint8Array(pdf.output("arraybuffer")) });
      setPreviewOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The contract could not be prepared.");
      requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      isPreparing.current = false;
      setPending(false);
    }
  }

  function downloadReviewedGroupPdf() {
    if (!currentReview || !previewOpen) return;
    const bytes = currentReview.bytes.slice();
    const url = URL.createObjectURL(new Blob([bytes.buffer], { type: "application/pdf" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = groupFilename;
    document.body.appendChild(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
      // Allow slower mobile download managers to acquire the blob first.
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
  }

  return <Card>
    <CardHeader className="px-3 sm:px-6">
      <CardTitle>Nova Royale Enclave group purchase</CardTitle>
      <p className="text-sm text-muted-foreground">List all purchasers for each plot. This outright-payment form previews a standalone PDF. It doesn’t save purchaser details, add a Vault entry or send anything to clients.</p>
    </CardHeader>
    <CardContent className="px-3 sm:px-6">
      <form onSubmit={submit} autoComplete="off" onInvalidCapture={(event) => {
        if (event.target instanceof HTMLElement) {
          const plot = event.target.closest<HTMLDetailsElement>("details[data-group-plot]");
          if (plot) plot.open = true;
        }
      }}>
        <fieldset className="min-w-0 space-y-5 max-md:[&_input:not([type=radio]):not([type=checkbox])]:min-h-12 max-md:[&_input:not([type=radio]):not([type=checkbox])]:text-base max-md:[&_textarea]:text-base" disabled={pending}>
        <section aria-labelledby={prefix + "plots"} className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
            <h2 id={prefix + "plots"} className="text-base font-semibold">Plots &amp; purchasers</h2>
            <p className="text-xs text-muted-foreground">{rows.length} {rows.length === 1 ? "plot" : "plots"} · {purchaserCount(rows)} {purchaserCount(rows) === 1 ? "purchaser" : "purchasers"}</p>
          </div>
        {rows.map((row, rowIndex) => <details key={row.key} open data-group-plot className="group/plot min-w-0 rounded-xl border">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 rounded-t-xl bg-muted/30 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 break-words font-semibold">Plot {rowIndex + 1}{row.plot.trim() && ` · ${row.plot.trim()}`}</span>
            <ChevronDown className="size-4 shrink-0 motion-safe:transition-transform group-open/plot:rotate-180" aria-hidden="true" />
          </summary>
          <div className="space-y-3 border-t p-3 sm:p-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
            <Label className="grid gap-2">Plot reference<Input required maxLength={16} value={row.plot} onChange={e => update(row.key, r => ({ ...r, plot: e.target.value }))} /></Label>
            <Label className="grid gap-2">Purchasing group address<Input required maxLength={130} value={row.address} onChange={e => update(row.key, r => ({ ...r, address: e.target.value }))} /></Label>
          </div>
          <Label className="grid gap-2">Plot size (if recorded on the survey)
            <select className="min-h-12 w-full rounded-md border bg-background px-3 text-sm" value={row.catalogSize ?? ""}
              onChange={e => { const value = e.target.value; update(row.key, r => ({ ...r, catalogSize: isCashPlotSize(value) ? value : undefined })); }}>
              <option value="">Not specified</option>
              {Object.entries(CASH_PLOT_SIZES).map(([value, size]) => <option key={value} value={value}>{size.label}</option>)}
            </select>
          </Label>
          {row.members.map((member, memberIndex) => <div key={memberIndex} className="grid items-end gap-2 rounded-md bg-muted/30 p-3 sm:grid-cols-[1fr_1fr_auto]">
            <Label className="grid gap-2">Purchaser {memberIndex + 1} legal name<Input required maxLength={90} value={member.name} onChange={e => changeMember(row.key, memberIndex, "name", e.target.value)} /></Label>
            <Label className="grid gap-2">Ghana Card number<Input required maxLength={20} placeholder="GHA-000000000-0" value={member.ghanaCard} onChange={e => changeMember(row.key, memberIndex, "ghanaCard", e.target.value)} /></Label>
            <div className="flex flex-wrap items-center gap-2">
              <Label className="min-h-12 gap-2 md:min-h-9"><input type="radio" name="representative" className="size-4 shrink-0" disabled={!member.ghanaCard || !member.name} checked={Boolean(representative) && representative === member.ghanaCard} onChange={() => { setRepresentative(member.ghanaCard); setConfirmed(false); }} /> Representative</Label>
              {row.members.length > 1 && <Button type="button" size="icon" variant="ghost" className="size-12 md:size-9" aria-label={`Remove purchaser ${memberIndex + 1} from plot ${rowIndex + 1}`} onClick={() => { update(row.key, r => ({ ...r, members: r.members.filter((_, i) => i !== memberIndex) })); remove(); }}><Trash2 /></Button>}
            </div>
          </div>)}
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-12 md:min-h-9" variant="outline" disabled={row.members.length >= MAX_MEMBERS_PER_PLOT} onClick={() => update(row.key, r => ({ ...r, members: [...r.members, blankMember()] }))}><Plus /> Add co-purchaser</Button>
            {rows.length > 1 && <Button type="button" className="min-h-12 md:min-h-9" variant="ghost" onClick={() => { setRows(previous => previous.filter(r => r.key !== row.key)); remove(); }}>Remove plot {rowIndex + 1}</Button>}
          </div>
          </div>
        </details>)}
        <Button type="button" variant="outline" className="min-h-12 w-full sm:w-auto md:min-h-9" disabled={rows.length >= MAX_GROUP_PLOTS} onClick={() => { setRows(previous => [...previous, blankRow(nextKey)]); setNextKey(k => k + 1); setConfirmed(false); }}><Plus /> Add another plot</Button>
        </section>
        <section aria-labelledby={prefix + "sale"} className="space-y-3 rounded-xl border p-3 sm:p-4">
        <h2 id={prefix + "sale"} className="text-base font-semibold">Sale details</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Label className="grid gap-2">Surveyed total (acres)<Input required inputMode="decimal" value={totalAcres} onChange={e => setAcres(e.target.value)} /></Label>
          <Label className="grid gap-2">Agreed outright price (GHS)<Input required inputMode="decimal" value={agreedPrice} onChange={e => setPrice(e.target.value)} /></Label>
          <Label className="grid gap-2">Survey plan number (optional)<Input maxLength={30} autoCapitalize="characters" value={surveyPlanNumber} onChange={e => setSurveyPlanNumber(e.target.value)} /></Label>
          <Label className="grid gap-2">Contact phone (optional)<Input type="tel" value={contactPhone} onChange={e => setPhone(e.target.value)} /></Label>
          <Label className="grid gap-2">Contact email (optional)<Input type="email" value={contactEmail} onChange={e => setEmail(e.target.value)} /></Label>
        </div>
        </section>
        <section aria-labelledby={prefix + "review"} className="space-y-3 rounded-xl border p-3 sm:p-4">
        <h2 id={prefix + "review"} className="text-base font-semibold">Review group contract</h2>
        <Label className="min-h-12 items-start gap-2 rounded-md bg-muted/30 p-3 font-normal"><input className="mt-0.5 size-4 shrink-0" type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I checked the purchasers’ names and Ghana Card details, and confirmed the named representative can act for the others.</Label>
        {canEditClauses && config && (
          <details className="rounded-lg border bg-card p-3 sm:p-4">
            <summary className="min-h-12 cursor-pointer py-3 text-sm font-semibold">Edit clauses for this group contract</summary>
            <div className="space-y-3 pt-2">
              <p className="text-xs text-muted-foreground">Changes apply only to this PDF. Keep the bracketed land fields intact. The payment wording is calculated separately from the agreed price.</p>
              <Label className="grid gap-2">Find a clause
                <Input value={clauseSearch} onChange={(event) => setClauseSearch(event.target.value)} />
              </Label>
              <Label className="grid gap-2">Clause to edit
                <select className="min-h-12 w-full min-w-0 rounded-md border bg-background px-2 text-sm" value={clauseId} onChange={(event) => setClauseId(event.target.value)}>
                  <option value="">Select a clause</option>
                  {matchingClauses.map((option) => <option key={option.id} value={option.id}>{option.group} · {option.marker}</option>)}
                </select>
              </Label>
              {matchingClauses.length === 0 && <p className="text-xs text-muted-foreground">No matching clauses.</p>}
              {activeClause && <>
                <Label className="grid gap-2">Wording for {activeClause.marker}
                  <Textarea rows={5} value={clauseOverrides[activeClause.id] ?? activeClause.text} onChange={(event) => setClauseOverrides((previous) => ({ ...previous, [activeClause.id]: event.target.value }))} />
                </Label>
                <Button type="button" variant="outline" onClick={() => setClauseOverrides((previous) => Object.fromEntries(Object.entries(previous).filter(([id]) => id !== activeClause.id)))}>Restore original wording</Button>
              </>}
              <p className="text-xs text-muted-foreground">{Object.keys(clauseOverrides).length} clauses changed</p>
            </div>
          </details>
        )}
        {error && <p ref={errorRef} tabIndex={-1} role="alert" className="text-sm text-destructive">{error}</p>}
        <p className="text-xs text-muted-foreground">Open every page before downloading. Closing keeps your place.</p>
        <Button type="submit" className="min-h-12 w-full sm:w-auto" disabled={!config || pending}><Eye />{pending ? "Preparing PDF…" : "Preview group contract"}</Button>
        </section>
        </fieldset>
      </form>
      {previewOpen && currentReview && <ContractPdfPreview pdf={currentReview.bytes} filename={groupFilename} progress={currentReview.progress} onClose={(progress) => {
        setPreviewOpen(false);
        setPreview((previous) => previous?.bytes === currentReview.bytes ? { ...previous, progress } : previous);
      }} onDownload={downloadReviewedGroupPdf} />}
    </CardContent>
  </Card>;
}
