"use client";

import { useMemo } from "react";
import Link from "next/link";
import { FilePlus2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/page-header";
import { useSessionStore } from "../../../auth/useSessionStore";
import { useAllLeads } from "../../payments/hooks/useLogPayment";
import { useConfig } from "../../manager/hooks/useConfigSettings";
import { useContractWorkspaceDrafts, useDeleteContractWorkspaceDraft } from "../hooks/useContractWorkspaceDraft";
import { useContractDrafts, useDeleteContractDraft } from "../hooks/useContractDrafts";
import { usePublishedContractTemplateVersions } from "../hooks/useContractTemplates";
import { readContractDraftEstate } from "../lib/contractDraftEstate";
import { ESTATES } from "../../../shared/lib/estates";
import { contractDraftReference } from "../lib/contractDraftReference";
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

  const privateDrafts = useContractWorkspaceDrafts();
  const discardPrivate = useDeleteContractWorkspaceDraft();
  const privateIds = new Set(privateDrafts.data?.map((draft) => draft.id));
  const mine = (drafts ?? []).filter((d) => d.createdBy === profile?.key && !privateIds.has(d.id));
  const others = (drafts ?? []).filter((d) => d.createdBy !== profile?.key);

  return (
    <div>
      <PageHeader
        title="Saved Drafts"
        description="Resume saved work, or start a new contract and choose Save as draft."
        action={
          <Button asChild className="min-h-12 md:min-h-9">
            <Link href="/dashboard/contract-of-sale/generate"><FilePlus2 /> New draft</Link>
          </Button>
        }
      />

      <Card className="mb-4">
        <CardContent className="space-y-3 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="text-base font-semibold">My private drafts</h2><p className="text-sm text-muted-foreground">Incomplete contract details are visible only to you.</p></div>
          </div>
          {privateDrafts.isPending && <p role="status" className="text-sm">Loading private drafts…</p>}
          {privateDrafts.isError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">The private drafts could not be loaded. <Button type="button" variant="outline" onClick={() => void privateDrafts.refetch()}>Retry</Button></div>}
          {privateDrafts.isSuccess && !privateDrafts.data?.length && <p className="text-sm text-muted-foreground">No private drafts saved yet.</p>}
          {!!privateDrafts.data?.length && <ul aria-label="Private drafts" className="space-y-2">
            {privateDrafts.data.map((draft) => <ContractDraftCard key={draft.id}
              title={(draft.leadId && leads?.find((lead) => lead.id === draft.leadId)?.name) || (draft.leadId ? draft.title : "Standalone purchaser draft")}
              updatedAt={draft.updatedAt}
              reference={contractDraftReference(draft.id)}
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
