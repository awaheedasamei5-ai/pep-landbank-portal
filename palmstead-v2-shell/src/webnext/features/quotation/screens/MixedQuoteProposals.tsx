"use client";

import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSessionStore } from '../../../auth/useSessionStore';
import { ESTATES } from '../../../shared/lib/estates';
import { cedis } from '../lib/mixedQuotation';
import { mixedQuoteRelease } from '../lib/mixedQuoteRelease';
import { saveOriginalQuoteDownload } from '../lib/mixedQuoteOriginal';
import { listMixedQuoteProposals, getMixedQuoteOriginal } from '../lib/mixedQuotePipeline';

export function MixedQuoteProposals({leadId,owner}:{leadId:string;owner:string}) {
  const profile=useSessionStore(s=>s.profile);
  const demo=useSessionStore(s=>s.demoMode);
  const [error,setError]=useState('');
  const q=useQuery({queryKey:['mixed-quote-proposals',profile?.key,profile?.role,leadId],
    queryFn:({signal})=>listMixedQuoteProposals(leadId,signal),enabled:mixedQuoteRelease.visible&&!demo&&!!profile?.active,staleTime:0,gcTime:0,retry:false,refetchOnMount:'always'});
  const canAttach=mixedQuoteRelease.canAttach&&profile?.active===true&&(profile.role==='manager'||profile.key===owner);
  if(!mixedQuoteRelease.visible||demo||!profile?.active)return null;
  async function download(item:NonNullable<typeof q.data>[number]){
    setError('');
    try{
      const original=await getMixedQuoteOriginal(item.id,leadId);
      saveOriginalQuoteDownload(original,'Quotation-'+item.estate+'-'+item.id.slice(0,8)+'.pdf');
    }catch{setError('Could not open this quotation PDF. Try again.');}
  }
  return <section aria-label="Linked quotation proposals" className="my-3 grid gap-3 rounded-lg border p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Quotation proposals</h2>
      {canAttach&&<Link className="text-sm font-semibold text-primary" href={'/dashboard/quotation/builder?lead='+encodeURIComponent(leadId)+'&scope='+(owner==='company'?'company':'pipeline')}>Create mixed quotation</Link>}
    </div>
    <p className="text-sm text-muted-foreground">Proposed prices and schedules. These don’t change the client’s deal balance.</p>
    {q.isError&&<p role="alert" className="text-sm">Couldn’t load proposals. <button type="button" className="underline" onClick={()=>void q.refetch()}>Retry</button></p>}
    {q.isPending&&<p role="status" className="text-sm">Loading proposals…</p>}
    {q.isSuccess&&q.data.length===0&&<p className="text-sm text-muted-foreground">No proposals saved yet.</p>}
    {q.isSuccess&&q.data.map(item=><div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
      <div><p className="font-semibold">{ESTATES[item.estate].name} · {cedis(item.quote.grandTotal)}</p>
        <p className="text-muted-foreground">{item.quote.lines.length} {item.quote.lines.length===1?'plot line':'plot lines'} · {item.quote.months?item.quote.months+' months':'Cash'}</p></div>
      <button type="button" className="font-medium text-primary" onClick={()=>void download(item)}>Download proposal PDF</button>
    </div>)}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}
