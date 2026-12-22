"use client";

import Link from "next/link";
import { ArrowRight, ChevronRight, Download, FileCheck2, FilePlus2, FileText, Inbox, Layers, PenTool, Vault as VaultIcon, FileBarChart } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { useContractRequests, useCanAdministerContracts } from "../hooks/useContractRequests";

import { CONTRACT_SAMPLE_FILES } from "../lib/contractSampleFiles";

const ROOT = "/dashboard/contract-of-sale";
const WORKSPACE = [
  { path: "drafts", title: "Saved Drafts", description: "Pick up an unfinished contract.", icon: FilePlus2 },
  { path: "requests", title: "Contract Requests", description: "Track and review contract requests.", icon: Inbox },
  { path: "vault", title: "Contract Vault", description: "Find issued PDFs and create corrections.", icon: VaultIcon },
] as const;
const MANAGEMENT = [
  { path: "templates", title: "Templates", icon: Layers },
  { path: "clauses", title: "Clause library", icon: FileCheck2 },
  { path: "style", title: "Style & text", icon: PenTool },
  { path: "reports", title: "Reports", icon: FileBarChart },
] as const;

export function ContractsHubScreen() {
  const canManage = useCanAdministerContracts();
  const requests = useContractRequests();
  const pending = requests.isSuccess ? requests.data.filter((request) => request.status === "pending").length : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Contract of Sale" description="Prepare, review and find contracts in one place." />

      <Link href={ROOT + "/generate"} className="group flex min-h-20 items-center gap-3 rounded-xl bg-primary p-4 text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 md:min-h-24 md:gap-4 md:px-6">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-foreground/15">
          <FileText className="size-5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold md:text-lg">Start a contract</span>
          <span className="block text-sm">Choose a client and preview the PDF.</span>
        </span>
        <ArrowRight className="size-5 shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
      </Link>

      <section aria-labelledby="contract-sample-title" className="rounded-xl border bg-card p-4">
        <h2 id="contract-sample-title" className="font-semibold">Download sample contract</h2>
        <p className="mt-1 text-sm text-muted-foreground">Share a draft for reading. No client details or prices are included.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {CONTRACT_SAMPLE_FILES.map(({ estate, label, filename }) => (
            <a key={estate} href={"/contract-sample/" + estate} download={filename} aria-label={"Download " + label + " sample contract"}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Download className="size-4" aria-hidden="true" /> {label}
            </a>
          ))}
        </div>
      </section>

      <nav className="space-y-2" aria-labelledby="contract-workspace-title">
        <h2 id="contract-workspace-title" className="text-base font-semibold">Your contract workspace</h2>
        <Card className="gap-0 divide-y overflow-hidden py-0 md:grid md:grid-cols-3 md:divide-y-0 md:divide-x">
          {WORKSPACE.map(({ path, title, description, icon: Icon }) => (
            <Link key={path} href={ROOT + "/" + path} className="group flex min-h-16 min-w-0 items-center gap-3 px-3 py-3 hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:items-start md:px-4 md:py-5">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <Icon className="size-4.5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{title}</span>
                <span className="block text-xs leading-relaxed text-muted-foreground">{description}</span>
                {path === "requests" && pending !== null && pending > 0 && (
                  <span className="mt-1 inline-block rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{pending} pending</span>
                )}
              </span>
              <ChevronRight className="size-4 shrink-0 self-center text-muted-foreground" aria-hidden="true" />
            </Link>
          ))}
        </Card>
      </nav>

      {canManage && (
        <nav aria-labelledby="contract-tools-title" className="space-y-2">
          <h2 id="contract-tools-title" className="text-base font-semibold">Management tools</h2>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {MANAGEMENT.map(({ path, title, icon: Icon }) => (
              <Link key={path} href={ROOT + "/" + path} className="flex min-h-12 min-w-0 items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                {title}
              </Link>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}
