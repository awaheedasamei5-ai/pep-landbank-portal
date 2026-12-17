"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FilePlus2, Sparkles, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableEmpty } from "@/components/table-empty";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/page-header";
import { useSessionStore } from "../../../auth/useSessionStore";
import { useAllLeads } from "../../payments/hooks/useLogPayment";
import { useConfig } from "../../manager/hooks/useConfigSettings";
import { useContractWorkspaceDrafts, useDeleteContractWorkspaceDraft } from "../hooks/useContractWorkspaceDraft";
import { useContractDrafts, useCreateContractDraft, useDeleteContractDraft } from "../hooks/useContractDrafts";
import { usePublishedContractTemplateVersions } from "../hooks/useContractTemplates";
import { readContractDraftEstate } from "../lib/contractDraftEstate";
import { ESTATES, ESTATE_KEYS, type EstateKey } from "../../../shared/lib/estates";
import { friendlyError } from "../../../shared/lib/friendlyError";
import { contractDraftHref } from "../lib/contractDraftResume";
import { useDraftReadinessNudge } from "../hooks/useContractAi";
import { resolveContractFields, resolveSections, findUnresolvedTokens, CONTRACT_FIELD_LABELS, type ContractFieldKey } from "../lib/contractFieldResolver";
import type { ContractDraft, ContractTemplateVersion, Lead, Config } from "../../../types/domain";

// NEW page (docs/plans/16-contract-of-sale-build-plan.md §4/§1.2) -- no
// prior work covers this. A draft is just a saved pointer at a client
// (and, once picked, a template) that hasn't been generated yet; "Resume"
// hands the lead straight to the real Generate screen rather than
// re-implementing KYC/pricing/template-pick logic a second time here.
export function ContractDraftsScreen() {
  const profile = useSessionStore((s) => s.profile);
  const { data: drafts, isLoading, isError, refetch } = useContractDrafts();
  const { data: leads } = useAllLeads();
  const { data: config } = useConfig();
  const { data: publishedVersions } = usePublishedContractTemplateVersions();
  const [createOpen, setCreateOpen] = useState(false);

  const privateDrafts = useContractWorkspaceDrafts();
  const discardPrivate = useDeleteContractWorkspaceDraft();
  const privateIds = new Set(privateDrafts.data?.map((draft) => draft.id));
  const mine = (drafts ?? []).filter((d) => d.createdBy === profile?.key && !privateIds.has(d.id));
  const others = (drafts ?? []).filter((d) => d.createdBy !== profile?.key);

  return (
    <div>
      <PageHeader
        title="Drafts"
        description="Contracts you've started but haven't generated yet."
        action={
          <Button onClick={() => setCreateOpen(true)}>
            <FilePlus2 />
            New draft
          </Button>
        }
      />

      <Card className="mb-4">
        <CardContent className="space-y-3 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="text-base font-semibold">My private drafts</h2><p className="text-sm text-muted-foreground">Incomplete contract details are visible only to you.</p></div>
            <Button asChild variant="outline"><Link href="/dashboard/contract-of-sale/generate">Start in the generator</Link></Button>
          </div>
          {privateDrafts.isPending && <p role="status" className="text-sm">Loading private drafts…</p>}
          {privateDrafts.isError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">The private drafts could not be loaded. <Button type="button" variant="outline" onClick={() => void privateDrafts.refetch()}>Retry</Button></div>}
          {privateDrafts.isSuccess && !privateDrafts.data?.length && <p className="text-sm text-muted-foreground">No private drafts saved yet.</p>}
          {privateDrafts.data?.map((draft) => <div key={draft.id} className="flex flex-wrap justify-between gap-2 rounded-md border p-3">
            <div>
              <p className="font-medium">{(draft.leadId && leads?.find((lead) => lead.id === draft.leadId)?.name) || (draft.leadId ? draft.title : "Standalone purchaser draft")}</p>
              <p className="text-xs text-muted-foreground">{new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Accra", dateStyle: "medium", timeStyle: "short" }).format(new Date(draft.updatedAt))}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline"><Link href={contractDraftHref(draft.id)}>Resume</Link></Button>
              <ConfirmDialog trigger={<Button type="button" variant="outline" disabled={discardPrivate.isPending}>Discard draft</Button>}
                title="Discard this private draft?" description="Only this draft is removed. No issued contract or Pipeline record changes."
                confirmLabel="Discard draft" onConfirm={() => discardPrivate.mutateAsync({ id: draft.id, updatedAt: draft.updatedAt }).then(() => undefined)} />
            </div>
          </div>)}
          {discardPrivate.isError && <p role="alert" className="text-sm text-destructive">{friendlyError(discardPrivate.error, "This draft was not discarded.")}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          <h2 className="mb-3 text-base font-semibold">Earlier drafts</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Client</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last updated</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableEmpty colSpan={4} message="Loading…" />
              ) : isError ? (
                <TableRow><TableCell colSpan={4}>
                  <div role="alert" className="flex flex-wrap items-center gap-2">
                    Could not load contract drafts.
                    <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>Retry</Button>
                  </div>
                </TableCell></TableRow>
              ) : mine.length === 0 ? (
                <TableEmpty colSpan={4} message="No drafts yet — start one from here or from Generate." />
              ) : (
                mine.map((d) => (
                  <DraftRow
                    key={d.id}
                    draft={d}
                    lead={leads?.find((l) => l.id === d.leadId) ?? null}
                    config={config ?? null}
                    publishedVersions={publishedVersions ?? []}
                  />
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {!isError && others.length > 0 && (
        <Card className="mt-6">
          <CardContent className="pt-6">
            <p className="mb-3 text-sm font-medium text-muted-foreground">Other staff&apos;s drafts</p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Client</TableHead>
                  <TableHead>Started by</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Last updated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {others.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="font-medium">
                      {d.clientName}
                      <DraftEstateLabel draft={d} />
                    </TableCell>
                    <TableCell>{d.createdByName}</TableCell>
                    <TableCell>
                      <Badge variant={d.status === "ready_to_generate" ? "secondary" : "outline"}>{d.status === "ready_to_generate" ? "Ready" : "In progress"}</Badge>
                    </TableCell>
                    <TableCell>{d.updatedAt.slice(0, 10)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <NewDraftDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}

function DraftEstateLabel({ draft }: { draft: ContractDraft }) {
  const estate = readContractDraftEstate(draft.fieldValues);
  return <div className="mt-0.5 whitespace-normal text-xs text-muted-foreground">
    {estate ? ESTATES[estate].name : "Estate not set"}
  </div>;
}

function DraftRow({
  draft,
  lead,
  config,
  publishedVersions,
}: {
  draft: ContractDraft;
  lead: Lead | null;
  config: Config | null;
  publishedVersions: ContractTemplateVersion[];
}) {
  const router = useRouter();
  const del = useDeleteContractDraft();

  // Draft-readiness nudge (docs/plans/16-contract-of-sale-build-plan.md
  // §3/§5 phase 9) -- the real deterministic verdict reuses the exact
  // same resolver + unresolved-token gate Generate itself enforces at
  // generation time, just run proactively here so staff see what's
  // missing without opening Generate first.
  const missingLabels = useMemo(() => {
    if (!lead || !config || !draft.templateId) return [];
    const version = publishedVersions.find((v) => v.templateId === draft.templateId);
    if (!version) return [];
    const fieldValues = resolveContractFields(lead, config);
    const resolved = resolveSections(version.content, fieldValues);
    const unresolvedKeys = findUnresolvedTokens(resolved);
    return unresolvedKeys.map((k) => CONTRACT_FIELD_LABELS[k as ContractFieldKey] ?? k);
  }, [lead, config, draft.templateId, publishedVersions]);

  const firstName = lead?.name.split(" ")[0] ?? lead?.name;
  const { data: nudge } = useDraftReadinessNudge(firstName, missingLabels);

  return (
    <TableRow>
      <TableCell className="font-medium">
        <div>{draft.clientName}</div>
        <DraftEstateLabel draft={draft} />
        {!draft.templateId ? (
          <div className="mt-0.5 text-xs text-muted-foreground">No template picked yet</div>
        ) : missingLabels.length > 0 ? (
          <div className="mt-0.5 flex items-start gap-1 text-xs text-muted-foreground">
            <Sparkles className="mt-0.5 size-3 shrink-0" />
            <span>{nudge ?? `Still needs: ${missingLabels.join(", ")}`}</span>
          </div>
        ) : null}
      </TableCell>
      <TableCell>
        <Badge variant={draft.status === "ready_to_generate" ? "secondary" : "outline"}>{draft.status === "ready_to_generate" ? "Ready" : "In progress"}</Badge>
      </TableCell>
      <TableCell>{draft.updatedAt.slice(0, 10)}</TableCell>
      <TableCell className="text-right">
        <div className="flex justify-end gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => router.push(contractDraftHref(draft.id))}
          >
            Resume
          </Button>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Delete draft" disabled={del.isPending} onClick={() => del.mutate(draft.id)}>
            <Trash2 />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

function NewDraftDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const { data: leads } = useAllLeads();
  const create = useCreateContractDraft();
  const [query, setQuery] = useState("");
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [estate, setEstate] = useState<EstateKey | "">("");

  const q = query.trim().toLowerCase();
  const matches = q ? (leads ?? []).filter((l) => l.name.toLowerCase().includes(q) || l.contact.includes(q)).slice(0, 8) : [];

  function resetDialog() {
    setSelectedLead(null);
    setQuery("");
    setEstate("");
    create.reset();
  }

  function createDraft() {
    if (!selectedLead || create.isPending) return;
    create.mutate({
      leadId: selectedLead.id,
      clientName: selectedLead.name,
      fieldValues: estate ? { contractSite: estate } : {},
    }, { onSuccess: (draft) => {
      onOpenChange(false);
      resetDialog();
      router.push(contractDraftHref(draft.id));
    } });
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (create.isPending) return;
      if (!nextOpen) resetDialog();
      onOpenChange(nextOpen);
    }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New draft</DialogTitle>
          <DialogDescription>Pick a client and, if agreed, the estate. This saves a draft without issuing a contract.</DialogDescription>
        </DialogHeader>
        {!selectedLead ? (
          <div className="space-y-2">
            <Input placeholder="Search any client by name or contact…" value={query} onChange={(e) => setQuery(e.target.value)} />
            {matches.length > 0 && (
              <div className="divide-y rounded-md border">
                {matches.map((l) => (
                  <button key={l.id} type="button" className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-muted/60" onClick={() => setSelectedLead(l)}>
                    <span className="font-medium">{l.name}</span>
                    <span className="text-xs text-muted-foreground">{l.contact}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-md border px-3 py-2">
              <span className="font-medium">{selectedLead.name}</span>
              <Button type="button" variant="ghost" size="sm" disabled={create.isPending}
                onClick={() => { setSelectedLead(null); setEstate(""); create.reset(); }}>
                Change
              </Button>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="new-draft-estate" className="block text-sm font-medium">Estate</label>
              <select id="new-draft-estate" className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                value={estate} disabled={create.isPending}
                onChange={(event) => setEstate(ESTATE_KEYS.find((key) => key === event.target.value) ?? "")}>
                <option value="">Not set</option>
                {ESTATE_KEYS.map((key) => <option key={key} value={key}>{ESTATES[key].name}</option>)}
              </select>
            </div>
          </div>
        )}
        {create.isError && <p role="alert" className="text-sm text-destructive">{friendlyError(create.error, "Could not create the draft. Please try again.")}</p>}
        <DialogFooter>
          <Button type="button" disabled={!selectedLead || create.isPending} onClick={createDraft}>
            {create.isPending ? "Creating…" : "Create draft"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
