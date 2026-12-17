"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ChevronDown, FileText, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { ESTATES, ESTATE_KEYS, type EstateKey } from "../../../shared/lib/estates";
import { friendlyError } from "../../../shared/lib/friendlyError";
import { PageHeader } from "@/components/page-header";
import { useLeads } from "../../pipeline/hooks/useLeads";
import { useContractRequests, useCreateContractRequest, useCanFulfilContracts, useFulfilContractRequest } from "../hooks/useContractRequests";
import { contractRequestPreviewHref } from "../lib/contractRequestIssuance";
import { ContractProgressRail } from "../components/ContractProgressRail";
import type { Lead, ContractRequest } from "../../../types/domain";

// Real table `contract_requests` (confirmed live): any signed-in staff can
// request one against their own lead; only Management or the 'elizabeth'
// key can mark it fulfilled (contract_requests_upd RLS). Native shadcn
// rebuild of web-next's ContractRequestsScreen -- same request/fulfil
// workflow, real Table instead of CSS-module rows.
export function ContractRequestsScreen() {
  const { data: requests, isLoading, isError, refetch } = useContractRequests();
  const canFulfil = useCanFulfilContracts();
  const [showForm, setShowForm] = useState(false);

  const sorted = [...(requests ?? [])].sort((a, b) => {
    const priority = { pending: 0, fulfilled: 1, allocation_reversed: 2 };
    return priority[a.status] - priority[b.status] || b.createdAt.localeCompare(a.createdAt);
  });

  return (
    <div>
      <PageHeader
        title="Contract requests"
        description={requests ? `${requests.length} total` : undefined}
        action={
          <div className="flex flex-wrap gap-2">
            {canFulfil && (
              <Button asChild variant="outline" className="min-h-12 md:min-h-9">
                <Link href="/dashboard/contract-of-sale/generate">
                  <FileText />
                  Generate
                </Link>
              </Button>
            )}
            <Button type="button" className="min-h-12 md:min-h-9" aria-expanded={showForm} onClick={() => setShowForm((v) => !v)}>
              <Plus />
              {showForm ? "Cancel" : "Request contract"}
            </Button>
          </div>
        }
      />

      {showForm && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>New contract request</CardTitle>
          </CardHeader>
          <CardContent>
            <NewRequestForm onDone={() => setShowForm(false)} />
          </CardContent>
        </Card>
      )}

      {isLoading || isError || sorted.length === 0 ? <Card><CardContent className="flex flex-wrap items-center gap-2">
        <p role={isError ? "alert" : "status"} className="text-sm text-muted-foreground">
          {isLoading ? "Loading contract requests…" : isError ? "Could not load contract requests." : "No contract requests yet."}
        </p>
        {isError && <Button type="button" variant="outline" className="min-h-12 md:min-h-9" onClick={() => void refetch()}>Retry</Button>}
      </CardContent></Card> : <>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:hidden" aria-label="Contract request cards">
          {sorted.map((request) => <RequestCard key={request.id} request={request} canFulfil={canFulfil && request.status === "pending"} />)}
        </ul>
        <Card className="hidden xl:block">
          <CardContent className="pt-2">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Client</TableHead><TableHead>Requested by</TableHead><TableHead>Date</TableHead>
                <TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {sorted.map((request) => <RequestRow key={request.id} request={request} canFulfil={canFulfil && request.status === "pending"} />)}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </>}
    </div>
  );
}

function NewRequestForm({ onDone }: { onDone: () => void }) {
  const { data: leads } = useLeads();
  const create = useCreateContractRequest();
  const [query, setQuery] = useState("");
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [note, setNote] = useState("");
  const [estate, setEstate] = useState<EstateKey | "">("");

  const q = query.trim().toLowerCase();
  const matches = q ? (leads ?? []).filter((l) => l.name.toLowerCase().includes(q) || l.contact.includes(q)).slice(0, 8) : [];

  async function submit() {
    if (!selectedLead || create.isPending) return;
    create.mutate({ leadId: selectedLead.id, requestedEstate: estate || null, note: note || undefined }, { onSuccess: onDone });
  }

  if (!selectedLead) {
    return (
      <div className="space-y-2">
        <Input aria-label="Search your clients by name or contact" className="min-h-12 md:min-h-9" placeholder="Search your clients by name or contact…" value={query} onChange={(e) => setQuery(e.target.value)} />
        {matches.length > 0 && (
          <div className="divide-y rounded-md border">
            {matches.map((l) => (
              <button
                key={l.id}
                type="button"
                className="flex min-h-12 w-full flex-col items-start px-3 py-2 text-left hover:bg-muted/60"
                onClick={() => { setSelectedLead(l); setEstate(""); create.reset(); }}
              >
                <span className="font-medium">{l.name}</span>
                <span className="text-xs text-muted-foreground">
                  {l.clientNo ? `${l.clientNo} · ` : ""}{l.contact} · {l.plotType}
                </span>
              </button>
            ))}
          </div>
        )}
        {q && matches.length === 0 && <p className="text-sm text-muted-foreground">No clients match &quot;{query}&quot;.</p>}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
        <span className="font-medium">{selectedLead.name}{selectedLead.clientNo ? ` · ${selectedLead.clientNo}` : ""}</span>
        <Button type="button" variant="ghost" size="sm" disabled={create.isPending} onClick={() => { setSelectedLead(null); setNote(""); setEstate(""); create.reset(); }}>
          Change
        </Button>
      </div>
      <div className="grid max-w-sm gap-2">
        <label htmlFor="request-estate" className="text-sm font-medium">Requested estate</label>
        <select id="request-estate" aria-describedby="request-estate-help"
          className="min-h-12 w-full rounded-md border bg-background px-3 py-2 text-sm md:min-h-9" value={estate}
          disabled={create.isPending}
          onChange={(event) => setEstate(ESTATE_KEYS.find((key) => key === event.target.value) ?? "")}>
          <option value="">Not specified</option>
          {ESTATE_KEYS.map((key) => <option key={key} value={key}>{requestEstateLabel(key)}</option>)}
        </select>
        <p id="request-estate-help" className="text-xs text-muted-foreground">The estate is confirmed separately when the contract is issued.</p>
      </div>
      <Textarea aria-label="Request note" disabled={create.isPending} placeholder="Note for whoever drafts this (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      {create.isError && <p role="alert" className="text-sm text-destructive">{friendlyError(create.error, "Could not save the contract request")}</p>}
      <Button type="button" className="min-h-12 w-full sm:w-auto md:min-h-9" disabled={create.isPending} onClick={submit}>
        {create.isPending ? "Sending…" : "Send request"}
      </Button>
    </div>
  );
}

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

function requestEstateLabel(estate: EstateKey): string {
  return estate === "nova-royal" ? "Nova Royale Enclave" : ESTATES[estate].name;
}

const requestDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Africa/Accra" });

function RequestedDate({ value }: { value: string }) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? <time dateTime={value}>{requestDate.format(date)}</time> : <span>Date not recorded</span>;
}

function RequestStatus({ request }: { request: ContractRequest }) {
  return <Badge variant={request.status === "pending" ? "outline" : "secondary"}>
    {request.status === "pending" ? "Pending" : request.status === "fulfilled" ? "Fulfilled" : "Allocation changed"}
  </Badge>;
}

function RequestProgress({ request }: { request: ContractRequest }) {
  return request.status === "allocation_reversed"
    ? <p className="py-2 text-sm text-muted-foreground">This request is closed. Use the request for the new confirmed allocation.</p>
    : <ContractProgressRail request={request} />;
}

function RequestActions({ request, canFulfil, mobile = false }: { request: ContractRequest; canFulfil: boolean; mobile?: boolean }) {
  const fulfil = useFulfilContractRequest();
  const previewHref = canFulfil ? contractRequestPreviewHref(request) : null;
  const [open, setOpen] = useState(false);
  if (!canFulfil || request.status !== "pending") return null;
  const sizing = mobile ? "min-h-12 flex-1" : "";
  return <div className={mobile ? "flex flex-wrap gap-2" : "flex flex-wrap justify-end gap-2"}>
    {previewHref && <Button asChild size="sm" variant="outline" className={sizing}>
      <Link href={previewHref} prefetch={false}>Preview contract</Link>
    </Button>}
    <Dialog open={open} onOpenChange={(value) => {
      if (!fulfil.isPending) { setOpen(value); fulfil.reset(); }
    }}>
      <DialogTrigger asChild><Button type="button" size="sm" variant="outline" className={sizing}>Mark fulfilled</Button></DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark this request fulfilled?</DialogTitle>
          <DialogDescription>This closes the request for {request.clientName}. It does not generate a contract.</DialogDescription>
        </DialogHeader>
        {fulfil.isError && <p role="alert" className="text-sm text-destructive">{friendlyError(fulfil.error, "Could not fulfil the request")}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-12 md:min-h-9" disabled={fulfil.isPending} onClick={() => { setOpen(false); fulfil.reset(); }}>Cancel</Button>
          <Button type="button" className="min-h-12 md:min-h-9" disabled={fulfil.isPending}
            onClick={() => fulfil.mutate(request.id, { onSuccess: () => setOpen(false) })}>
            {fulfil.isPending ? "Saving…" : "Mark fulfilled"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

function RequestCard({ request, canFulfil }: { request: ContractRequest; canFulfil: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const progressId = useId();
  return <li className="min-w-0">
    <Card className="h-full border py-0 ring-0">
      <CardContent className="flex h-full flex-col gap-3 p-3.5">
        <div className="flex min-w-0 gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-xs font-semibold" aria-hidden="true">{initials(request.clientName)}</span>
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-sm font-semibold">{request.clientName}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{request.requestedEstate ? requestEstateLabel(request.requestedEstate) : "Estate not specified"}</p>
            <div className="mt-1.5"><RequestStatus request={request} /></div>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-2 text-xs">
          <div className="min-w-0"><dt className="text-muted-foreground">Requested by</dt><dd className="break-words font-medium">{request.requestedByName || "Not recorded"}</dd></div>
          <div><dt className="text-muted-foreground">Date</dt><dd className="font-medium"><RequestedDate value={request.createdAt} /></dd></div>
        </dl>
        {request.note && <p className="break-words whitespace-pre-wrap rounded-lg bg-muted/35 p-2.5 text-sm">{request.note}</p>}
        <div className="mt-auto space-y-2 border-t pt-2">
          <Button type="button" variant="ghost" className="min-h-12 w-full justify-between" aria-expanded={expanded} aria-controls={progressId} onClick={() => setExpanded((value) => !value)}>
            Request progress <ChevronDown className={expanded ? "rotate-180" : ""} aria-hidden="true" />
          </Button>
          <div id={progressId} hidden={!expanded}>{expanded && <RequestProgress request={request} />}</div>
          <RequestActions request={request} canFulfil={canFulfil} mobile />
        </div>
      </CardContent>
    </Card>
  </li>;
}

function RequestRow({ request, canFulfil }: { request: ContractRequest; canFulfil: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const progressId = useId();
  return (
    <>
      <TableRow>
        <TableCell className="whitespace-normal">
          <div className="flex items-start gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold" aria-hidden="true">{initials(request.clientName)}</span>
            <div className="min-w-0">
              <Button type="button" variant="link" className="h-auto p-0 text-left font-medium whitespace-normal" aria-expanded={expanded} aria-controls={progressId} onClick={() => setExpanded((v) => !v)}>
                {request.clientName} <ChevronDown className={expanded ? "rotate-180" : ""} aria-hidden="true" />
              </Button>
              <p className="text-xs text-muted-foreground">Requested estate: {request.requestedEstate ? requestEstateLabel(request.requestedEstate) : "Not specified"}</p>
              {request.note && <p className="break-words text-xs text-muted-foreground">{request.note}</p>}
            </div>
          </div>
        </TableCell>
        <TableCell className="whitespace-normal">{request.requestedByName}</TableCell>
        <TableCell><RequestedDate value={request.createdAt} /></TableCell>
        <TableCell><RequestStatus request={request} /></TableCell>
        <TableCell><RequestActions request={request} canFulfil={canFulfil} /></TableCell>
      </TableRow>
      <TableRow id={progressId} hidden={!expanded}>
        <TableCell colSpan={5} className="bg-muted/30">{expanded && <RequestProgress request={request} />}</TableCell>
      </TableRow>
    </>
  );
}
