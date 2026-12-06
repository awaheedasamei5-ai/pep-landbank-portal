"use client";

import { Button } from "@/components/ui/button";

export function EngagementUnavailable({ onRetry, register = false }: { onRetry: () => void; register?: boolean }) {
  return (
    <div role="alert" className="my-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
      <div>
        <p className="text-sm font-medium">{register ? "Could not verify the lead register." : "Could not verify the full activity and totals."}</p>
        <p className="text-sm text-muted-foreground">Nothing incomplete is shown. Try again to reload.</p>
      </div>
      <Button variant="outline" size="sm" onClick={onRetry}>Retry</Button>
    </div>
  );
}
