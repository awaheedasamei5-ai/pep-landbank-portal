"use client";

import Link from "next/link";
import { Download, FileText, History, Link2, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useState, type ReactElement, type ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ContractGeneration } from "../../../types/domain";
import { issuedNovaPlotId } from "../lib/contractVaultSearch";

type VaultRecordProps = {
  records: readonly ContractGeneration[];
  templateName: (record: ContractGeneration) => string;
  manager: boolean;
  onDownload: (path: string) => Promise<void>;
  onShare: (record: ContractGeneration) => void;
  onHistory: (record: ContractGeneration) => void;
  onRemove: (record: ContractGeneration) => void;
};

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Accra" });
function DateStamp({ value }: { value: string }) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? <time dateTime={value}>{shortDate.format(date)}</time> : <span>Date not recorded</span>;
}

function RecordBadges({ record }: { record: ContractGeneration }) {
  return (
    <span className="contents">
      {record.leadId == null && <Badge variant="outline">Walk-in</Badge>}
      {record.fieldValuesSnapshot.revisionOfGenerationId && <Badge variant="outline">Corrected copy</Badge>}
      {record.voidedAt && <Badge variant="secondary">Removed</Badge>}
    </span>
  );
}

function PlotId({ record }: { record: ContractGeneration }) {
  const plotId = issuedNovaPlotId(record);
  return plotId ? <p className="mt-1 break-all text-xs text-muted-foreground">Plot ID: <span className="font-medium text-foreground">{plotId}</span></p> : null;
}

function RemovedNote({ record }: { record: ContractGeneration }) {
  return record.voidedAt ? (
    <p className="mt-1 break-words text-xs text-muted-foreground">Removed <DateStamp value={record.voidedAt} />{record.voidReason ? ` · ${record.voidReason}` : ""}</p>
  ) : null;
}

function TemplateLabel({ record, getName }: { record: ContractGeneration; getName: VaultRecordProps["templateName"] }) {
  if (!record.templateId) {
    return record.isLegacyRecord ? "Issuance log" : record.pdfStoragePath ? "Standard PDF" : "Generation record";
  }
  return <>{getName(record)}{record.versionNumberSnapshot != null && <span className="ml-1 text-xs text-muted-foreground">v{record.versionNumberSnapshot}</span>}</>;
}

function ActionTip({ label, children }: { label: string; children: ReactElement }) {
  return <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger><TooltipContent side="top" sideOffset={6}>{label}</TooltipContent></Tooltip>;
}

function RecordActions({ record, mobile, manager, onDownload, onShare, onHistory, onRemove }: {
  record: ContractGeneration;
  mobile?: boolean;
} & Pick<VaultRecordProps,"manager" | "onDownload" | "onShare" | "onHistory" | "onRemove">) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pdf = record.pdfStoragePath;
  const canCorrect = !!pdf && !record.voidedAt;
  const canShare = canCorrect && !!record.leadId;
  const canHistory = manager && !!record.leadId && !!pdf;
  const canRemove = manager && !record.voidedAt;
  const correctHref = record.leadId
    ? `/dashboard/contract-of-sale/generate?lead=${encodeURIComponent(record.leadId)}&correct=${encodeURIComponent(record.id)}`
    : `/dashboard/contract-of-sale/generate?copy=${encodeURIComponent(record.id)}`;

  async function download() {
    if (!pdf || busy) return;
    setFailed(false); setBusy(true);
    try { await onDownload(pdf); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }

  const downloadLabel = busy ? "Preparing PDF…" : "Download PDF";
  if (mobile) {
    return <>
      {(pdf || canCorrect || canShare || canHistory || canRemove) && <div className="flex flex-wrap items-center gap-2 border-t pt-3" aria-label="Contract actions" role="group">
        {pdf && <Button type="button" variant="outline" className="min-h-12" aria-label={downloadLabel} disabled={busy} onClick={() => void download()}><Download aria-hidden="true" />{busy ? "Wait…" : "PDF"}</Button>}
        {canCorrect && <Button asChild variant="ghost" className="min-h-12"><Link href={correctHref} aria-label="Create corrected copy"><Pencil aria-hidden="true" />Correct</Link></Button>}
        {(canShare || canHistory || canRemove) && <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="ml-auto size-12" aria-label="More contract actions"><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            {canShare && <DropdownMenuItem className="min-h-12" onSelect={() => onShare(record)}><Link2 aria-hidden="true" />Get download link</DropdownMenuItem>}
            {canHistory && <DropdownMenuItem className="min-h-12" onSelect={() => onHistory(record)}><History aria-hidden="true" />Link history</DropdownMenuItem>}
            {canRemove && <DropdownMenuItem variant="destructive" className="min-h-12" onSelect={() => onRemove(record)}><Trash2 aria-hidden="true" />Remove from active list</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>}
      </div>}
      {failed && <p role="alert" className="text-xs text-destructive">The PDF could not download. Try again.</p>}
    </>;
  }

  const controls: (ReactNode | false)[] = [
    !!pdf && <ActionTip label={downloadLabel}><Button type="button" size="icon-sm" variant="ghost" aria-label={downloadLabel} disabled={busy} onClick={() => void download()}><Download aria-hidden="true" /></Button></ActionTip>,
    canCorrect && <ActionTip label="Create corrected copy"><Button asChild size="icon-sm" variant="ghost"><Link href={correctHref} aria-label="Create corrected copy"><Pencil aria-hidden="true" /></Link></Button></ActionTip>,
    canShare && <ActionTip label="Get download link"><Button type="button" size="icon-sm" variant="ghost" aria-label="Get download link" onClick={() => onShare(record)}><Link2 aria-hidden="true" /></Button></ActionTip>,
    canHistory && <ActionTip label="Link history"><Button type="button" size="icon-sm" variant="ghost" aria-label="Link history" onClick={() => onHistory(record)}><History aria-hidden="true" /></Button></ActionTip>,
    canRemove && <ActionTip label="Remove from active list"><Button type="button" size="icon-sm" variant="ghost" className="text-destructive hover:text-destructive" aria-label="Remove from active list" onClick={() => onRemove(record)}><Trash2 aria-hidden="true" /></Button></ActionTip>,
  ];
  return <>
    <div className="flex justify-end gap-1" aria-label="Contract actions" role="group">
      {controls.map((control, index) => <span key={index} className="grid size-8 shrink-0 place-items-center" aria-hidden={control ? undefined : true}>{control}</span>)}
    </div>
    {failed && <p role="alert" className="mt-1 text-right text-xs text-destructive">The PDF could not download. Try again.</p>}
  </>;
}

export function ContractVaultRecords({ records, templateName, ...actions }: VaultRecordProps) {
  return <>
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:hidden" aria-label="Contract records">
      {records.map((record) => (
        <li key={`${record.isLegacyRecord ? "log" : "pdf"}-${record.id}`} className="min-w-0">
          <Card className="h-full border border-border py-0 shadow-none ring-0">
            <CardContent className="flex h-full min-w-0 flex-col gap-3 p-3.5">
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><FileText className="size-4" aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <h2 className="break-words text-sm font-semibold">{record.clientName}</h2>
                  <p className="mt-0.5 break-words text-xs text-muted-foreground"><TemplateLabel record={record} getName={templateName} /></p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5"><RecordBadges record={record} /></div>
                  <PlotId record={record} />
                  <RemovedNote record={record} />
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <div className="min-w-0"><dt className="text-muted-foreground">Generated by</dt><dd className="break-words font-medium">{record.generatedByName || "Not recorded"}</dd></div>
                <div className="min-w-0"><dt className="text-muted-foreground">Date</dt><dd className="font-medium"><DateStamp value={record.generatedAt} /></dd></div>
              </dl>
              {!record.pdfStoragePath && <p className="text-xs text-muted-foreground">No stored PDF</p>}
              <div className="mt-auto"><RecordActions record={record} mobile {...actions} /></div>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
    <Card className="hidden xl:block">
      <CardContent className="pt-2">
        <Table>
          <TableHeader><TableRow>
            <TableHead>Client</TableHead><TableHead>Template</TableHead><TableHead>Generated by</TableHead>
            <TableHead>Date</TableHead><TableHead className="text-right">Actions</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {records.map((record) => (
              <TableRow key={`${record.isLegacyRecord ? "log" : "pdf"}-${record.id}`}>
                <TableCell className="min-w-40 whitespace-normal">
                  <div className="flex flex-wrap items-center gap-2"><span className="break-words font-medium">{record.clientName}</span><RecordBadges record={record} /></div>
                  <PlotId record={record} />
                  <RemovedNote record={record} />
                </TableCell>
                <TableCell className="whitespace-normal"><TemplateLabel record={record} getName={templateName} /></TableCell>
                <TableCell className="whitespace-normal">{record.generatedByName || "Not recorded"}</TableCell>
                <TableCell><DateStamp value={record.generatedAt} /></TableCell>
                <TableCell className="text-right"><RecordActions record={record} {...actions} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  </>;
}
