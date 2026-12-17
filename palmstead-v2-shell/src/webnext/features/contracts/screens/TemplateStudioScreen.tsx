"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Layers, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/page-header";
import { useCanAdministerContracts } from "../hooks/useContractRequests";
import { useContractTemplates, useContractTemplateVersions, useCreateContractTemplate, useCreateContractTemplateVersion } from "../hooks/useContractTemplates";
import type { ContractTemplate, ContractTemplateVersionStatus } from "../../../types/domain";

const STATUS_LABEL: Record<ContractTemplateVersionStatus, string> = {
  draft: "Draft",
  in_review: "In review",
  published: "Published",
  archived: "Archived",
};

const STATUS_VARIANT: Record<ContractTemplateVersionStatus, "outline" | "secondary" | "destructive"> = {
  draft: "outline",
  in_review: "secondary",
  published: "secondary",
  archived: "outline",
};

// CONTRACT_OF_SALE_BLUEPRINT.md §6.1 -- colored thumbnail-card grid,
// converged from PandaDoc's real template library and Syncfusion's
// Document Template Studio Dashboard.jsx (both real sources studied for
// the blueprint). Native shadcn rebuild of web-next's TemplateStudioScreen.
export function TemplateStudioScreen() {
  const canManage = useCanAdministerContracts();
  if (!canManage) {
    return <PageHeader title="Templates" description="You don't have access to this. Ask a manager if you need it." />;
  }
  return <TemplateLibrary />;
}

function TemplateLibrary() {
  const router = useRouter();
  const { data: templates, isLoading, isError, refetch } = useContractTemplates();
  const createTemplate = useCreateContractTemplate();
  const createVersion = useCreateContractTemplateVersion();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");

  async function submitNew() {
    if (!name.trim() || createTemplate.isPending || createVersion.isPending) return;
    const template = await createTemplate.mutateAsync({ name: name.trim() });
    await createVersion.mutateAsync({ templateId: template.id, versionNumber: 1 });
    setName("");
    setCreating(false);
    router.push(`/dashboard/contract-of-sale/templates/${template.id}`);
  }

  return (
    <div>
      <PageHeader title="Templates" description="Template Studio — draft, version, and publish the Contract of Sale document." />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {creating ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col gap-3 pt-6">
              <Input autoFocus aria-label="Template name" placeholder="Template name" className="min-h-12 text-base md:min-h-9 md:text-sm" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submitNew()} />
              <div className="flex gap-2">
                <Button className="min-h-12 md:min-h-9" disabled={createTemplate.isPending || createVersion.isPending || !name.trim()} onClick={submitNew}>
                  {createTemplate.isPending ? "Creating…" : "Create"}
                </Button>
                <Button className="min-h-12 md:min-h-9" variant="ghost" onClick={() => setCreating(false)}>
                  Cancel
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <button type="button" onClick={() => setCreating(true)} className="group rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Card className="h-full border-dashed transition-colors group-hover:border-primary/50">
              <CardContent className="flex h-full min-h-12 items-center justify-center gap-2 px-3 py-2 text-muted-foreground group-hover:text-primary sm:min-h-32 sm:flex-col sm:py-5">
                <Plus className="size-6" />
                <span className="text-sm font-medium">New template</span>
              </CardContent>
            </Card>
          </button>
        )}

        {isLoading && (
          <Card>
            <CardContent className="pt-6 text-sm text-muted-foreground">Loading…</CardContent>
          </Card>
        )}
        {isError && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm sm:col-span-full">
            Templates could not be loaded.
            <Button variant="outline" className="min-h-12 md:min-h-9" onClick={() => void refetch()}>Retry</Button>
          </div>
        )}
        {!isLoading && !isError && (templates ?? []).length === 0 && !creating && (
          <Card className="sm:col-span-2 lg:col-span-3 xl:col-span-4">
            <CardContent className="pt-6 text-center text-sm text-muted-foreground">No contract templates yet — create one to get started.</CardContent>
          </Card>
        )}

        {templates?.map((t) => (
          <TemplateCard key={t.id} template={t} />
        ))}
      </div>
    </div>
  );
}

function TemplateCard({ template }: { template: ContractTemplate }) {
  const { data: versions, isPending, isError } = useContractTemplateVersions(template.id);
  const published = versions?.find((v) => v.status === "published");
  const latest = versions?.[0] ?? null;
  const pillStatus = latest?.status;
  const statusText = isError ? "Version unavailable" : pillStatus ? STATUS_LABEL[pillStatus] : isPending ? "Checking versions…" : "No versions";

  return (
    <Link href={`/dashboard/contract-of-sale/templates/${template.id}`} className="group min-w-0 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card className="gap-0 px-3 py-3 hover:border-primary/50 sm:hidden">
        <div className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <Layers className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="break-words text-sm font-semibold">{template.name}</p>
            <p className="text-xs text-muted-foreground">{latest ? `Latest: v${latest.versionNumber} · ` : ""}{statusText}</p>
            {published && published.id !== latest?.id && <p className="text-xs text-muted-foreground">Published: v{published.versionNumber}</p>}
          </div>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </div>
      </Card>
      <Card className="hidden h-full overflow-hidden transition-colors group-hover:border-primary/50 sm:flex">
        <div className="h-1.5 bg-primary" />
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <span className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary">
              <Layers className="size-4" />
            </span>
            <Badge variant={pillStatus ? STATUS_VARIANT[pillStatus] : "outline"}>{statusText}</Badge>
          </div>
          <CardTitle className="mt-2 break-words">{template.name}</CardTitle>
        </CardHeader>
        {latest && <CardContent className="font-mono text-xs text-muted-foreground">Latest: v{latest.versionNumber} · {latest.createdAt.slice(0, 10)}{published && published.id !== latest.id && <p>Published: v{published.versionNumber}</p>}</CardContent>}
      </Card>
    </Link>
  );
}

