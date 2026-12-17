"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FilePlus2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { ContractDraftCard } from "../components/ContractDraftCard";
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
        title="Saved Drafts"
        description="Contracts you've started but haven't generated yet."
        action={
          <Button className="min-h-12 md:min-h-9" onClick={() => setCreateOpen(true)}>
            <FilePlus2 />
            New draft
          </Button>
        }
      />

      <Card className="mb-4">
        <CardContent className="space-y-3 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="text-base font-semibold">My private drafts</h2><p className="text-sm text-muted-foreground">Incomplete contract details are visible only to you.</p></div>
            <Button asChild variant="outline" className="min-h-12 md:min-h-9"><Link href="/dashboard/contract-of-sale/generate">Open generator</Link></Button>
          </div>
          {privateDrafts.isPending && <p role="status" className="text-sm">Loading private drafts…</p>}
          {privateDrafts.isError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">The private drafts could not be loaded. <Button type="button" variant="outline" onClick={() => void privateDrafts.refetch()}>Retry</Button></div>}
          {privateDrafts.isSuccess && !privateDrafts.data?.length && <p className="text-sm text-muted-foreground">No private drafts saved yet.</p>}
          {!!privateDrafts.data?.length && <ul aria-label="Private drafts" className="space-y-2">
            {privateDrafts.data.map((draft) => <ContractDraftCard key={draft.id}
              title={(draft.leadId && leads?.find((lead) => lead.id === draft.leadId)?.name) || (draft.leadId ? draft.title : "Standalone purchaser draft")}
              updatedAt={draft.updatedAt}
              resumeHref={contractDraftHref(draft.id)}
              discardDisabled={discardPrivate.isPending}
              onDiscard={() => discardPrivate.mutateAsync({ id: draft.id, updatedAt: draft.updatedAt })}
            />)}
          </ul>}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3">
          <h2 className="text-base font-semibold">Earlier drafts</h2>
          {isLoading ? <p role="status" className="text-sm text-muted-foreground">Loading earlier drafts…</p> :
            isError ? <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">Could not load earlier drafts.
              <Button type="button" variant="outline" onClick={() => void refetch()}>Retry</Button>
            </div> :
            mine.length === 0 ? <p className="text-sm text-muted-foreground">No earlier drafts of your own.</p> :
            <ul aria-label="Earlier drafts" className="space-y-2">{mine.map((d) => <DraftRow
              key={d.id} draft={d} lead={leads?.find((l) => l.id === d.leadId) ?? null}
              config={config ?? null} publishedVersions={publishedVersions ?? []}
            />)}</ul>}
        </CardContent>
      </Card>

      {!isError && others.length > 0 && <Card className="mt-4">
        <CardContent className="space-y-3">
          <h2 className="text-base font-semibold">Other staff’s earlier drafts</h2>
          <ul aria-label="Other staff’s earlier drafts" className="space-y-2">
            {others.map((draft) => <ContractDraftCard key={draft.id} title={draft.clientName} updatedAt={draft.updatedAt} status={<DraftStatus draft={draft} />}
              subtitle={<><DraftEstateLabel draft={draft} /><span>Started by {draft.createdByName}</span></>}
            />)}
          </ul>
        </CardContent>
      </Card>}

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
    <ContractDraftCard
      title={draft.clientName} updatedAt={draft.updatedAt} status={<DraftStatus draft={draft} />}
      subtitle={<>
        <DraftEstateLabel draft={draft} />
        {!draft.templateId ? <p className="mt-0.5">No template picked yet</p> : missingLabels.length > 0 && <p className="mt-0.5 flex items-start gap-1">
          <Sparkles className="mt-0.5 size-3 shrink-0" aria-hidden="true" />{nudge ?? `Still needs: ${missingLabels.join(", ")}`}
        </p>}
      </>}
      resumeHref={contractDraftHref(draft.id)} earlier discardDisabled={del.isPending}
      onDiscard={() => del.mutateAsync(draft.id)}
    />
  );
}

function DraftStatus({ draft }: { draft: ContractDraft }) {
  const ready = draft.status === "ready_to_generate";
  return <Badge variant={ready ? "secondary" : "outline"}>{ready ? "Ready" : "In progress"}</Badge>;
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
            <Input aria-label="Search client name or contact" placeholder="Search any client by name or contact…" value={query} onChange={(e) => setQuery(e.target.value)} />
            {matches.length > 0 && (
              <div className="divide-y rounded-md border">
                {matches.map((l) => (
                  <button key={l.id} type="button" className="flex min-h-12 w-full flex-col items-start px-3 py-2 text-left hover:bg-muted/60" onClick={() => setSelectedLead(l)}>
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
