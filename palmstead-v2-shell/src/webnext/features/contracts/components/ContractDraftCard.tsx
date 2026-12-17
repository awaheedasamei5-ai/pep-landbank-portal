"use client";

import Link from "next/link";
import { ArrowRight, FileText, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { friendlyError } from "../../../shared/lib/friendlyError";

const stamp = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Accra", dateStyle: "medium", timeStyle: "short" });

export function ContractDraftCard({ title, updatedAt, subtitle, status, reference, resumeHref, onDiscard, discardDisabled, earlier = false }: {
  title: string;
  updatedAt: string;
  subtitle?: ReactNode;
  reference?: string | null;
  status?: ReactNode;
  resumeHref?: string;
  onDiscard?: () => Promise<unknown>;
  discardDisabled?: boolean;
  earlier?: boolean;
}) {
  const date = new Date(updatedAt);
  return <li className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-3.5 md:grid md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-center md:gap-4">
    <div className="flex min-w-0 gap-2.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><FileText className="size-4" aria-hidden="true" /></span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5"><h3 className="break-words text-sm font-semibold">{title}</h3>{status}</div>
        {reference && <p className="mt-0.5 text-xs text-muted-foreground">Draft reference: <span className="font-mono font-semibold text-foreground">{reference}</span></p>}
        {subtitle && <div className="mt-0.5 break-words text-xs text-muted-foreground">{subtitle}</div>}
      </div>
    </div>
    <div className="space-y-0.5 text-xs">
      <p className="text-muted-foreground">Last saved</p>
      {Number.isFinite(date.getTime()) ? <time dateTime={updatedAt} className="font-medium">{stamp.format(date)}</time> : <span>Date not recorded</span>}
    </div>
    {(resumeHref || onDiscard) && <div className="flex min-w-0 gap-2 border-t pt-3 md:justify-end md:border-0 md:pt-0">
      {resumeHref && <Button asChild variant="outline" className="min-h-12 flex-1 justify-between md:min-h-9 md:flex-none">
        <Link href={resumeHref}>Resume <ArrowRight className="size-4" aria-hidden="true" /></Link>
      </Button>}
      {onDiscard && <DiscardDraftButton reference={reference} earlier={earlier} disabled={discardDisabled} discard={onDiscard} />}
    </div>}
  </li>;
}

function DiscardDraftButton({ discard, earlier, disabled, reference }: { discard: () => Promise<unknown>; earlier: boolean; disabled?: boolean; reference?: string | null }) {
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  return <Dialog open={open} onOpenChange={(next) => {
    if (!working) { setOpen(next); setError(""); }
  }}>
    <Tooltip><TooltipTrigger asChild>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-12 shrink-0 text-destructive md:size-9" aria-label="Discard draft" disabled={disabled}>
          <Trash2 className="size-4" aria-hidden="true" />
        </Button>
      </DialogTrigger>
    </TooltipTrigger><TooltipContent side="top" sideOffset={6}>Discard draft</TooltipContent></Tooltip>
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{earlier ? "Discard this earlier draft?" : "Discard this private draft?"}</DialogTitle>
        <DialogDescription>{reference && <>Draft reference: {reference}. </>}Only this draft is removed. No issued contract or Pipeline record changes.</DialogDescription>
      </DialogHeader>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={working} className="min-h-12 md:min-h-9" onClick={() => setOpen(false)}>Cancel</Button>
        <Button type="button" variant="destructive" disabled={working} className="min-h-12 md:min-h-9" onClick={async () => {
          if (working) return;
          setWorking(true); setError("");
          try { await discard(); setOpen(false); }
          catch (cause) { setError(friendlyError(cause, "The draft was not discarded. Try again.")); }
          finally { setWorking(false); }
        }}>{working ? "Discarding…" : "Discard draft"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
