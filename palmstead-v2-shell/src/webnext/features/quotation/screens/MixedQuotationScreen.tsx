"use client";

import { useState } from 'react';
import Link from 'next/link';
import { ESTATES, ESTATE_KEYS, type EstateKey } from '../../../shared/lib/estates';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { canUseCompanyInterest, resolveMixedInterest } from '../lib/mixedQuotationInterest';
import { CASH_PLOT_SIZES } from '../lib/plotCatalog';
import { cedis, quoteClientRows, reconcileMixedQuote, type MixedQuote, type QuoteClientInput, type QuoteLineInput, type ScheduleInput } from '../lib/mixedQuotation';

const newLine=(id: number)=>({id,preset:'custom',label:'',quantity:'1',unitPrice:'',discountPerPlot:''});
const fieldClass='mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm';
const sectionClass='rounded-xl border bg-card p-4 sm:p-6';
const actionClass='rounded-md border px-3 py-2 text-sm font-semibold disabled:opacity-50';
const primaryClass='rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50';

export function MixedQuotationScreen() {
  const {data:config}=useConfig();
  const [estate,setEstate]=useState<EstateKey>('royal-palm');
  const [sequence,setSequence]=useState(2);
  const [lines,setLines]=useState([newLine(1)]);
  const [client,setClient]=useState<QuoteClientInput>({name:'',contact:'',email:'',address:''});
  const [mode,setMode]=useState<ScheduleInput['mode']>('cash');
  const [months,setMonths]=useState(6);
  const [deposit,setDeposit]=useState('');
  const [financeCharge,setFinanceCharge]=useState('');
  const [overrideCompanyInterest,setOverrideCompanyInterest]=useState(false);
  const canUseSettings=canUseCompanyInterest(lines,months);
  const useAgreed=!canUseSettings || overrideCompanyInterest;
  let appliedInterest='';
  const [amounts,setAmounts]=useState<string[]>(Array.from({length:6},()=> ''));
  const [downloadError,setDownloadError]=useState('');
  const [downloading,setDownloading]=useState(false);
  let quote: MixedQuote|undefined;
  let error='';
  try {
    appliedInterest=resolveMixedInterest({lines,months,cash:mode==='cash',useAgreed,agreed:financeCharge,config});
    quote=reconcileMixedQuote(lines,mode==='cash'?{mode}:{mode,months,deposit,financeCharge:appliedInterest,amounts});
  } catch (e) { error=e instanceof Error?e.message:'Could not calculate this quotation.'; }
  const clientRows=quoteClientRows(client);
  function patch(id:number, changes:Partial<QuoteLineInput> & {preset?:string}){
    setLines(items=>items.map(item=>item.id===id?{...item,...changes}:item));
    setDownloadError('');
  }
  function changeSize(id:number, value:string){
    if(value==='custom'){patch(id,{preset:value,label:'',unitPrice:'',discountPerPlot:''});return;}
    if(value==='full'){
      if(config)patch(id,{preset:value,label:'70 × 100 ft',unitPrice:String(config.fullPrice),discountPerPlot:String(config.fullDiscount)});
      return;
    }
    const size=CASH_PLOT_SIZES[value as keyof typeof CASH_PLOT_SIZES];
    if(size)patch(id,{preset:value,label:size.label,unitPrice:String(size.unitPrice),discountPerPlot:''});
  }
  function changeTerm(term: number){
    setMonths(term);
    setFinanceCharge('');
    setAmounts(previous=>Array.from({length:term},(_,i)=>previous[i]??''));
  }
  async function download(){
    if(!quote||!client.name.trim()||downloading)return;
    setDownloading(true);setDownloadError('');
    try{
      const {buildMixedQuotationPdf}=await import('../lib/mixedQuotationPdf');
      const file=client.name.trim().replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,70)||'Client';
      buildMixedQuotationPdf(quote,client,estate).save('Quotation-'+estate+'-'+file+'.pdf');
    }catch{setDownloadError('Could not prepare the PDF. Try again.');}
    finally{setDownloading(false);}
  }
  return <main className="mx-auto grid w-full max-w-6xl gap-5 px-3 py-4 sm:px-6">
    <header>
      <Link href="/dashboard/quotation" className="text-sm font-medium text-primary">Back to Standard Quotation</Link>
      <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Quotation</p>
      <h1 className="text-2xl font-semibold sm:text-3xl">Build a custom quotation</h1>
      <p className="mt-1 text-sm text-muted-foreground">Combine plot sizes and set a schedule that matches the client’s agreement.</p>
    </header>

    <fieldset className="grid min-w-0 gap-5 border-0 p-0">
    <section className={sectionClass} aria-labelledby="quote-client">
      <h2 id="quote-client" className="mb-3 font-semibold">Estate and client</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Estate template<select className={fieldClass} value={estate} onChange={e=>setEstate(e.target.value as EstateKey)}>{ESTATE_KEYS.map(key=><option key={key} value={key}>{ESTATES[key].name}</option>)}</select></label>
        <label className="text-sm">Client name<input className={fieldClass} maxLength={120} value={client.name} onChange={e=>setClient({...client,name:e.target.value})}/></label>
        <label className="text-sm">Phone (optional)<input type="tel" className={fieldClass} maxLength={40} value={client.contact} onChange={e=>setClient({...client,contact:e.target.value})}/></label>
        <label className="text-sm">Email (optional)<input type="email" className={fieldClass} maxLength={160} value={client.email} onChange={e=>setClient({...client,email:e.target.value})}/></label>
        <label className="text-sm sm:col-span-2">Address (optional)<input className={fieldClass} maxLength={220} value={client.address} onChange={e=>setClient({...client,address:e.target.value})}/></label>
      </div>
    </section>

    <section className={sectionClass} aria-labelledby="quote-plots">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="quote-plots" className="font-semibold">Plots and discounts</h2>
        <button type="button" className={actionClass} disabled={lines.length>=40} onClick={()=>{setLines([...lines,newLine(sequence)]);setSequence(sequence+1);}}>Add plot line</button>
      </div>
      <div className="grid gap-3">
        {lines.map((line,i)=><fieldset key={line.id} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4">
          <legend className="px-2 text-xs font-semibold text-muted-foreground">Plot line {i+1}</legend>
          <label className="text-sm">Size<select className={fieldClass} value={line.preset} onChange={e=>changeSize(line.id,e.target.value)}>
            <option value="custom">Custom dimensions</option>
            <option value="full" disabled={!config}>70 × 100 ft · standard</option>
            {Object.entries(CASH_PLOT_SIZES).map(([key,size])=><option key={key} value={key}>{size.label}</option>)}
          </select></label>
          <label className="text-sm">Quantity<input inputMode="numeric" className={fieldClass} value={line.quantity} onChange={e=>patch(line.id,{quantity:e.target.value})}/></label>
          <label className="text-sm">Unit price (GHS)<input inputMode="decimal" className={fieldClass} value={line.unitPrice} onChange={e=>patch(line.id,{unitPrice:e.target.value})}/></label>
          <label className="text-sm">Discount per plot (GHS)<input inputMode="decimal" className={fieldClass} value={line.discountPerPlot} placeholder="0.00" onChange={e=>patch(line.id,{discountPerPlot:e.target.value})}/></label>
          {line.preset==='custom'&&<label className="text-sm sm:col-span-2">Plot dimensions or description<input className={fieldClass} placeholder="e.g. 170 × 70 ft" value={line.label} maxLength={80} onChange={e=>patch(line.id,{label:e.target.value})}/></label>}
          {lines.length>1&&<button type="button" className={actionClass+' w-fit self-end'} onClick={()=>setLines(lines.filter(x=>x.id!==line.id))}>Remove plot line</button>}
        </fieldset>)}
      </div>
    </section>

    <section className={sectionClass} aria-labelledby="quote-schedule">
      <h2 id="quote-schedule" className="mb-3 font-semibold">Payment schedule</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Payment method<select className={fieldClass} value={mode} onChange={e=>setMode(e.target.value as ScheduleInput['mode'])}>
          <option value="cash">Cash payment</option><option value="equal">Equal monthly installments</option><option value="manual">Custom monthly installments</option>
        </select></label>
        {mode!=='cash'&&<>
          <label className="text-sm">Payment term<select className={fieldClass} value={months} onChange={e=>changeTerm(Number(e.target.value))}>{Array.from({length:36},(_,i)=><option key={i} value={i+1}>{i+1} {i===0?'month':'months'}</option>)}</select></label>
          <label className="text-sm">Initial deposit (GHS)<input className={fieldClass} inputMode="decimal" value={deposit} onChange={e=>setDeposit(e.target.value)} placeholder="0.00"/></label>
          {canUseSettings&&<label className="text-sm">Interest source<select className={fieldClass} value={useAgreed?'agreed':'settings'} onChange={e=>setOverrideCompanyInterest(e.target.value==='agreed')}><option value="settings">Quotation Settings (standard full plots)</option><option value="agreed">Agreed total interest</option></select></label>}
          {!useAgreed?<p className="self-end text-sm">Interest from settings: <strong>{appliedInterest?'GHS '+appliedInterest:'Unavailable'}</strong></p>:<label className="text-sm">Agreed total interest (GHS)<input className={fieldClass} inputMode="decimal" value={financeCharge} onChange={e=>setFinanceCharge(e.target.value)} placeholder="Enter amount or 0" aria-required="true"/></label>}
          {!canUseSettings&&<p className="text-sm text-muted-foreground sm:col-span-2">For these plot sizes or this term, enter the total interest agreed with the client. No rate is applied automatically.</p>}

        </>}
      </div>
      {mode==='manual'&&<div className="mt-4 grid gap-3 sm:grid-cols-3">{amounts.map((value,i)=><label className="text-sm" key={i}>Month {i+1} amount (GHS)<input className={fieldClass} inputMode="decimal" value={value} onChange={e=>setAmounts(items=>items.map((m,j)=>i===j?e.target.value:m))}/></label>)}</div>}
    </section>

    </fieldset>
    <section className={sectionClass} aria-labelledby="quote-review">
      <h2 id="quote-review" className="mb-3 font-semibold">Review quotation</h2>
      {clientRows.length>0&&<dl className="mb-3 grid gap-1 text-sm">{clientRows.map(([label,value])=><div key={label}><dt className="inline font-medium">{label}: </dt><dd className="inline break-words">{value}</dd></div>)}</dl>}
      {error&&<p role="status" className="mb-4 text-sm text-destructive">{error}</p>}
      {quote&&<>
        <ul className="grid gap-2 text-sm">{quote.lines.map((item,i)=><li className="rounded-lg border p-3" key={i}>
          <p className="font-semibold">{item.label} <span className="text-muted-foreground">· Qty {item.quantity}</span></p>
          <p>{cedis(item.unitPrice)} per plot{item.discountPerPlot>BigInt(0)?' · Discount '+cedis(item.discountPerPlot)+' per plot':''}</p>
          <p className="font-semibold">{cedis(item.net)} line total</p>
        </li>)}</ul>
        <div className="my-3 text-sm">
          {quote.discount>BigInt(0)&&<p>Total discount: {cedis(quote.discount)}</p>}
          {quote.financeCharge>BigInt(0)&&<p>Total interest: {cedis(quote.financeCharge)}</p>}
          <p className="text-lg font-semibold">Final payable: {cedis(quote.grandTotal)}</p>
          {quote.months>0&&<p>Deposit: {cedis(quote.deposit)} · Balance: {cedis(quote.grandTotal-quote.deposit)}</p>}
        </div>
        {quote.months>0&&<table className="my-4 w-full text-left text-sm"><thead><tr className="border-b"><th>Month</th><th>Payment</th><th>Balance</th></tr></thead><tbody>{quote.installments.map(row=><tr key={row.month} className="border-b"><td className="py-1.5">{row.month}</td><td>{cedis(row.amount)}</td><td>{cedis(row.remaining)}</td></tr>)}</tbody></table>}
      </>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryClass} disabled={!quote||!client.name.trim()||downloading} onClick={()=>void download()}>{downloading?'Preparing PDF…':'Download quotation PDF'}</button>
      </div>
      {downloadError&&<p role="alert" className="mt-2 text-sm text-destructive">{downloadError}</p>}
    </section>
  </main>;
}
