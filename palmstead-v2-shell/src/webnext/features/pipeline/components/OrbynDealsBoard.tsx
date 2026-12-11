"use client";

// Column/card structure adapted from OrbynAdmin CRM, upstream 6c2796f, MIT.
// The Palmstead register supplies the already-filtered, authorized rows.
import { useMemo, useState } from "react";
import { ArrowUpRight, Columns3 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ghs } from "../../../shared/lib/format";
import { STAGE_FUNNEL_LABELS, STAGE_FUNNEL_ORDER } from "../lib/pipelineListLogic";
import type { Lead } from "../../../types/domain";

const colors = ["#4c76e3","#14a690","#b48124","#8e5ad3","#21945f","#d46775"];
const perLane=6;
type OpenClient=(id:string,source:HTMLButtonElement)=>void;
export function OrbynDealsBoard({ rows, openClient }: {rows:readonly Lead[];openClient:OpenClient}) {
  const [open,setOpen]=useState(false);
  const [limits,setLimits]=useState<Record<string,number>>({});
  const stages=useMemo(()=>open?STAGE_FUNNEL_ORDER.map((stage,index)=>({
    stage, color:colors[index%colors.length], label:STAGE_FUNNEL_LABELS[stage], items:rows.filter(lead=>lead.stage===stage),
  })):[],[rows,open]);
  return (
    <Card className="mb-4 min-w-0">
      <details open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 font-medium">
          <Columns3 size={16} aria-hidden="true"/> Deals by stage
        </summary>
        {open&&<><CardHeader>
          <CardTitle>Deals Pipeline</CardTitle>
          <CardDescription>Matches your current register filters. Select a client to open their record.</CardDescription>
        </CardHeader><CardContent>
          <div className="flex gap-4 overflow-x-auto pb-2 md:grid md:grid-cols-2 md:overflow-visible md:pb-0 2xl:grid-cols-3">
            {stages.map(({stage,color,label,items})=>{
              const limit=limits[stage]??perLane;
              const visible=items.slice(0,limit);
              return <section key={stage} aria-label={label} className="flex w-72 min-w-0 shrink-0 flex-col gap-3 md:w-auto">
                <h3 className="flex min-w-0 items-center gap-2 text-sm font-medium">
                  <span className="size-2.5 shrink-0 rounded-full" aria-hidden="true" style={{background:color}}/>
                  {label} <span className="text-muted-foreground">{items.length}</span>
                </h3>
                <div className="flex flex-col gap-2">
                  {visible.map(lead=><button key={lead.id} type="button" data-client-entry="true"
                    onClick={event=>openClient(lead.id,event.currentTarget)}
                    className="min-h-11 min-w-0 rounded-lg border bg-card p-3 text-left shadow-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary motion-reduce:transition-none">
                    <span className="flex min-w-0 items-start justify-between gap-2">
                      <span className="min-w-0 break-words text-sm font-medium">{lead.name}</span>
                      <ArrowUpRight size={14} aria-hidden="true" className="shrink-0"/>
                    </span>
                    <span className="mt-1 block break-words text-xs text-muted-foreground">{ghs(lead.grandTotal)}</span>
                  </button>)}
                  {!items.length&&<p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">No matching leads</p>}
                  {items.length>limit&&<button type="button" className="min-h-11 self-start text-xs font-medium underline" onClick={()=>setLimits(value=>({...value,[stage]:limit+perLane}))}>
                    {`Show ${Math.min(perLane,items.length-limit)} more`}
                  </button>}
                </div>
              </section>;
            })}
          </div>
        </CardContent></>}
      </details>
    </Card>
  );
}
