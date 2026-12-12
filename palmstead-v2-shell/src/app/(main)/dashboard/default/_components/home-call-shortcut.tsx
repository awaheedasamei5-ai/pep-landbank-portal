"use client";

import { ArrowUpRight, Phone } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { Card, CardContent } from "@/components/ui/card";
import { isWorkspaceEnabled } from "@/webnext/shared/lib/scopedEngagementRead";

export type CallShortcutViewer = { key: string; role: string; active: boolean };

export function HomeCallShortcut({ viewer }: { viewer?: CallShortcutViewer | null }) {
  if (viewer?.active !== true || !isWorkspaceEnabled("staff", viewer)) return null;

  return (
    <Card className="gap-0 py-0">
      <CardContent className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3 sm:px-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary" aria-hidden="true">
          <Phone className="size-4" />
        </span>
        <div className="min-w-0 flex-1 basis-40">
          <h2 className="text-sm font-semibold">Client follow-ups</h2>
          <p className="text-xs text-muted-foreground">Open My Pipeline’s staff-entered call history.</p>
        </div>
        <Link href="/dashboard/pipeline/calls" prefetch={false}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2">
          Open Call Log <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </Link>
      </CardContent>
    </Card>
  );
}
