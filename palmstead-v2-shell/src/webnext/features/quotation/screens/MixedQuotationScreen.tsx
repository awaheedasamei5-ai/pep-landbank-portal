"use client";

import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ESTATE_KEYS, type EstateKey } from '../../../shared/lib/estates';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useLead } from '../../pipeline/hooks/useLead';
import { prepareMixedQuoteOriginal, saveOriginalQuoteDownload, type MixedQuoteOriginal } from '../lib/mixedQuoteOriginal';
import { requireSupabase } from '@/lib/supabase.client';
import { checkMixedQuotation, mixedReviewMaterial, MIXED_REVIEW_WARNINGS, type ReviewWarning } from '../lib/mixedQuoteReview';
import { saveQuotationLeadDraft } from '../lib/quotationLeadDraft';
import type { PaymentPlanKey } from '../lib/quotationLogic';
import { mixedQuoteRelease } from '../lib/mixedQuoteRelease';
import { attachMixedQuoteProposal } from '../lib/mixedQuotePipeline';
import { makeMixedSnapshot, type MixedQuoteSnapshot } from '../lib/mixedQuoteSnapshot';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { loadImageAsDataUri } from '../../../shared/lib/image';
import { canUseCompanyInterest, resolveMixedInterest } from '../lib/mixedQuotationInterest';
import { CASH_PLOT_SIZES, cashCatalogPrice, commercialEstateName, isCashPlotSize, type CashPlotSize } from '../../../shared/lib/plotSizeCatalog';
import { cedis, quoteClientRows, reconcileMixedQuote, type MixedQuote, type QuoteClientInput, type QuoteLineInput, type ScheduleInput } from '../lib/mixedQuotation';

const newLine=(id: number, preset?: CashPlotSize)=>{
  const size=preset?CASH_PLOT_SIZES[preset]:undefined;
  return {id,preset:preset??'custom',label:size?.label??'',quantity:'1',unitPrice:'',useCatalogPrice:!!size,discountPerPlot:''};
};
const fieldClass='mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm';
const sectionClass='rounded-xl border bg-card p-4 sm:p-6';
const actionClass='rounded-md border px-3 py-2 text-sm font-semibold disabled:opacity-50';
const primaryClass='rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50';

type SinglePlotForm = { size: CashPlotSize; client: QuoteClientInput; onClientChange: (client: QuoteClientInput) => void };

export function MixedQuotationScreen({leadId,workspace='pipeline',initialSize,singlePlot}:{leadId?:string;workspace?:'pipeline'|'company';initialSize?:CashPlotSize;singlePlot?:SinglePlotForm}={}) {
  const router=useRouter();
  const profile=useSessionStore(s=>s.profile);
  const demo=useSessionStore(s=>s.demoMode);
  const leadQuery=useLead(leadId??'',workspace);
  const target=leadQuery.isFetchedAfterMount&&!leadQuery.isError?leadQuery.data:null;
  const canAttach=Boolean(mixedQuoteRelease.canAttach&&!demo&&target&&!target.deletedAt&&profile?.active&&(profile.role==='manager'||profile.key===target.agent));
  const [pendingAttach,setPendingAttach]=useState<{id:string;leadId:string;scope:string;snapshot:MixedQuoteSnapshot;original:MixedQuoteOriginal}|null>(null);
  const [attachStatus,setAttachStatus]=useState<'idle'|'saving'|'failed'|'saved'>('idle');
  const [attachError,setAttachError]=useState('');
  const saveGuard=useRef(false);
  const originalRef=useRef<{key:string;bytes:ArrayBuffer}|null>(null);
  const currentDownloadKey=useRef<()=>string|null>(()=>null);
  const currentAttachTarget=useRef<string|null>(null);
  const scope=JSON.stringify([profile?.key,profile?.role,profile?.active,leadId,workspace,demo]);
  const attachScope=useRef<string|null>(scope);
  useLayoutEffect(()=>{
    attachScope.current=scope;
    // The parent remounts the form when the selected size changes. Retire this
    // instance before any pending PDF can finish and offer its old file.
    return ()=>{attachScope.current=null;};
  },[scope]);
  const {data:config}=useConfig();
  const [estateChoice,setEstateChoice]=useState<{scope:string;estate:EstateKey}|null>(null);
  const estate=estateChoice?.scope===scope?estateChoice.estate:leadId?'':'royal-palm';
  const [sequence,setSequence]=useState(2);
  const [lineDrafts,setLines]=useState(() => [newLine(1, singlePlot?.size ?? initialSize)]);
  const lines=lineDrafts.map(line=>line.useCatalogPrice && isCashPlotSize(line.preset)
    ? {...line,unitPrice:config?String(cashCatalogPrice(line.preset,config)):''} : line);
  const [localClient,setLocalClient]=useState<QuoteClientInput>({name:'',contact:'',email:'',address:''});
  const client=singlePlot?.client??localClient;
  const setClient=singlePlot?.onClientChange??setLocalClient;
  useEffect(()=>{
    originalRef.current=null;setPendingAttach(null);setAttachStatus('idle');setAttachError('');
    setLocalClient({name:'',contact:'',email:'',address:''});
  },[scope]);
  const boundClient=target?{...client,name:target.name}:client;
  const [mode,setMode]=useState<ScheduleInput['mode']>('cash');
  const [months,setMonths]=useState(6);
  const [deposit,setDeposit]=useState('');
  const [depositMode,setDepositMode]=useState<'standard'|'percent'|'amount'|'none'>('standard');
  const noDeposit=mode!=='cash'&&depositMode==='none';
  const scheduleMode=noDeposit?'equal':mode;
  const [depositPercent,setDepositPercent]=useState('');
  const [depositIncludesInterest,setDepositIncludesInterest]=useState(false);
  const ratePercent=depositMode==='standard'?String(config?.defaultDepositPct??30):depositPercent;
  const percentDeposit=(depositMode==='amount'||noDeposit)?undefined:{percent:ratePercent,includeInterest:depositIncludesInterest};
  const depositBasis=noDeposit?'No deposit':depositMode==='amount'?'Fixed agreed amount':ratePercent+'% of '+(depositIncludesInterest?'net price plus extended payment charges':'net price');
  const [financeCharge,setFinanceCharge]=useState('');
  const [overrideCompanyInterest,setOverrideCompanyInterest]=useState(false);
  const canUseSettings=canUseCompanyInterest(lines,months);
  const useAgreed=!canUseSettings || overrideCompanyInterest;
  let appliedInterest='';
  const [amounts,setAmounts]=useState<string[]>(Array.from({length:6},()=> ''));
  const [downloadError,setDownloadError]=useState('');
  const [downloading,setDownloading]=useState(false);
  const [aiReview,setAiReview]=useState<{key:string;order:ReviewWarning[];usedModel:boolean}|null>(null);
  const [aiPending,setAiPending]=useState(false);
  const reviewGuard=useRef(false);
  const revision=useRef('');
  let figures:ReturnType<typeof mixedReviewMaterial>|undefined;
  let quote: MixedQuote|undefined;
  let warnings: ReviewWarning[]=[];
  let error='';
  try {
    appliedInterest=resolveMixedInterest({lines,months,cash:mode==='cash',useAgreed,agreed:financeCharge,config});
    quote=reconcileMixedQuote(lines,mode==='cash'?{mode}:{mode:scheduleMode==='manual'?'manual':'equal',months,deposit,percentDeposit,noDeposit,financeCharge:appliedInterest,amounts});
    figures=mixedReviewMaterial(quote);
    warnings=checkMixedQuotation(figures).warnings;
  } catch (e) { quote=undefined; error=e instanceof Error?e.message:'Could not calculate this quotation.'; }
  const reviewKey=quote&&figures?scope+'|'+JSON.stringify(figures):'';
  revision.current=reviewKey;
  const visibleReview=aiReview?.key===reviewKey?aiReview:null;
  const listedWarnings=visibleReview?.order??warnings;
  async function requestAiReview(){
    if(!reviewKey||!figures||!warnings.length||!profile?.active||demo||reviewGuard.current||visibleReview?.usedModel)return;
    const key=reviewKey;
    const valid=[...warnings];
    reviewGuard.current=true;setAiPending(true);
    try{
      const {data,error}=await requireSupabase().functions.invoke('mixed-quote-review',{body:figures});
      if(error)throw error;
      const requested:ReviewWarning[]=(Array.isArray(data?.warnings)?data.warnings:[]).filter((code:unknown):code is ReviewWarning=>valid.includes(code as ReviewWarning));
      const order=[...new Set([...requested,...valid])];
      if(revision.current===key)setAiReview({key,order,usedModel:data?.usedModel===true&&requested.length>0});
    }catch{
      if(revision.current===key)setAiReview({key,order:valid,usedModel:false});
    }finally{
      reviewGuard.current=false;setAiPending(false);
    }
  }
  const clientRows=quoteClientRows(boundClient);
  function reviewedBytesKey(snapshot: MixedQuoteSnapshot) {
    if(!config)throw new Error('Quotation Template Settings are not ready.');
    const settingsKey=[config.quoteCompanyName,config.quoteSiteName,config.quoteDocTypeText,config.quoteFooterAddress,config.quoteNotesText,config.quoteLandNoteText,config.quoteAccentColor,config.quoteLogoImage,profile?.name,profile?.signatureData];
    return scope+'|'+JSON.stringify([snapshot,settingsKey,depositBasis]);
  }
  useLayoutEffect(()=>{
    // Inputs are locked while downloading, but query refreshes can still
    // replace the price, template settings, or linked client on screen.
    currentAttachTarget.current=canAttach&&target&&target.id===leadId&&!leadQuery.isFetching?target.id:null;
    currentDownloadKey.current=()=>{
      if(!quote||!estate||(leadId&&!target))return null;
      try{return reviewedBytesKey(makeMixedSnapshot(quote,boundClient,estate));}
      catch{return null;}
    };
  });
  async function getReviewedBytes(review: MixedQuote, person: QuoteClientInput, template: EstateKey, snapshot: MixedQuoteSnapshot) {
    if(!config)throw new Error('Quotation Template Settings are not ready.');
    const key=reviewedBytesKey(snapshot);
    if(originalRef.current?.key===key)return originalRef.current.bytes;
    const [{buildMixedQuotationPdf},logo]=await Promise.all([
      import('../lib/mixedQuotationPdf'),
      config.quoteLogoImage || loadImageAsDataUri('/trulander-logo.png'),
    ]);
    if(!logo)throw new Error('The quotation logo could not load.');
    const bytes=buildMixedQuotationPdf(review,person,template,{config,logo,preparedBy:profile?.name??'',signature:profile?.signatureData??null,depositBasis}).output('arraybuffer');
    if(attachScope.current===scope)originalRef.current={key,bytes};
    return bytes;
  }
  async function saveProposal(){
    if(!canAttach||!target||!estate||downloading||saveGuard.current||attachStatus==='saved')return;
    if(pendingAttach && (pendingAttach.scope!==scope||pendingAttach.leadId!==target.id))return;
    if(!pendingAttach&&!quote)return;
    saveGuard.current=true;
    let attempted=false;
    try{
      setAttachStatus('saving');setAttachError('');
      let active=pendingAttach;
      if(!active&&quote){
        const snapshot=makeMixedSnapshot(quote,boundClient,estate);
        const key=reviewedBytesKey(snapshot);
        const original=await prepareMixedQuoteOriginal(await getReviewedBytes(quote,boundClient,estate,snapshot));
        if(attachScope.current!==scope)return;
        // The price, template or client can refresh while the PDF and its
        // checksum are prepared. Do not create an ID or write an obsolete
        // first proposal. A retry after an uncertain write is different:
        // preserve its original snapshot, checksum and ID exactly.
        if(currentAttachTarget.current!==target.id||currentDownloadKey.current()!==key){
          setAttachStatus('idle');
          setAttachError('Quotation details or client access changed while the PDF was preparing. No proposal was saved. Review the updated quotation and try again.');
          return;
        }
        active={id:crypto.randomUUID(),leadId:target.id,scope,snapshot,original};
        setPendingAttach(active);
      }
      if(!active)return;
      if(attachScope.current!==active.scope)return;
      if(currentAttachTarget.current!==active.leadId){
        setAttachStatus(pendingAttach?'failed':'idle');
        setAttachError('Could not verify access to this client record. No new save was attempted.');
        return;
      }
      attempted=true;
      await attachMixedQuoteProposal(active.id,active.leadId,active.snapshot,active.original);
      if(attachScope.current===active.scope){setAttachStatus('saved');setPendingAttach(null);}
    }catch{
      if(attachScope.current===scope){
        setAttachStatus(attempted||pendingAttach?'failed':'idle');
        if(!attempted&&!pendingAttach)setAttachError('Could not prepare the quotation PDF. No proposal was saved. Try again.');
      }
    }finally{saveGuard.current=false;}
  }
  function patch(id:number, changes:Partial<QuoteLineInput> & {preset?:string;useCatalogPrice?:boolean}){
    setLines(items=>items.map(item=>item.id===id?{...item,...changes}:item));
    setDownloadError('');
  }
  function changeSize(id:number, value:string){
    if(value==='custom'){patch(id,{preset:value,label:'',unitPrice:'',useCatalogPrice:false,discountPerPlot:''});return;}
    if(value==='full'){
      if(config)patch(id,{preset:value,label:'70 × 100 ft',unitPrice:String(config.fullPrice),useCatalogPrice:false,discountPerPlot:String(config.fullDiscount)});
      return;
    }
    if(!isCashPlotSize(value))return;
    const size=CASH_PLOT_SIZES[value];
    patch(id,{preset:value,label:size.label,unitPrice:'',useCatalogPrice:true,discountPerPlot:''});
  }
  function changeTerm(term: number){
    setMonths(term);
    setFinanceCharge('');
    setAmounts(previous=>Array.from({length:term},(_,i)=>previous[i]??''));
  }
  const lineSize = lines.length === 1 && isCashPlotSize(lines[0].preset) ? CASH_PLOT_SIZES[lines[0].preset] : null;
  const convertible = !noDeposit && !leadId && !!lineSize && !!quote && !!estate && (mode === 'cash' || (mode === 'equal' && [3,6,9,12].includes(months)));
  function startDeal(company: boolean) {
    if (!convertible || !lineSize || !quote || !estate || !boundClient.name.trim() || !boundClient.contact.trim()) return;
    const { quantity, unitPrice } = quote.lines[0];
    if (![unitPrice, quote.discount, quote.deposit, quote.financeCharge, quote.grandTotal].every(value=>Number.isSafeInteger(Number(value)))) return;
    saveQuotationLeadDraft({
      name: boundClient.name.trim(), contact: boundClient.contact.trim(), address: boundClient.address.trim(),
      plotType: lineSize.label, salesEstateKey: estate, noPlots: quantity,
      paymentPlan: mode === 'cash' ? 'Full Payment' : `${months} Months` as PaymentPlanKey,
      unitPrice: Number(unitPrice)/100, discount: Number(quote.discount)/100,
      extendedCharge: (Number(quote.financeCharge)/100).toFixed(2),
      depositTarget: mode === 'cash' ? undefined : Number(quote.deposit)/100,
      ...(company ? {agentKeyOverride: 'company'} : {}), leadSource: 'Quotation', returnTo: '/dashboard/quotation',
    });
    router.push('/dashboard/pipeline/new');
  }
  async function download(){
    if(!quote||!estate||!boundClient.name.trim()||downloading||(leadId&&!target))return;
    setDownloading(true);setDownloadError('');
    try{
      const snapshot=makeMixedSnapshot(quote,boundClient,estate);
      const key=reviewedBytesKey(snapshot);
      const bytes=await getReviewedBytes(quote,boundClient,estate,snapshot);
      if(attachScope.current!==scope)return;
      if(currentDownloadKey.current()!==key){
        setDownloadError('Quotation details changed while the PDF was preparing. Review the updated quotation and download again.');
        return;
      }
      const file=boundClient.name.trim().replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,70)||'Client';
      const sizeSuffix=singlePlot ? '-'+singlePlot.size+'-ft' : '';
      saveOriginalQuoteDownload(bytes,'Quotation-'+estate+'-'+file+sizeSuffix+'.pdf');
    }catch{if(attachScope.current===scope)setDownloadError('Could not prepare the PDF. Try again.');}
    finally{if(attachScope.current===scope)setDownloading(false);}
  }
  const Container = singlePlot ? 'div' : 'main';
  return <Container className={singlePlot ? 'grid min-w-0 gap-4' : 'mx-auto grid w-full max-w-6xl gap-5 px-3 py-4 sm:px-6'}>
    {!singlePlot&&<header>
      <Link href="/dashboard/quotation" className="text-sm font-medium text-primary">Back to Standard Quotation</Link>
      <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Quotation</p>
      <h1 className="text-2xl font-semibold sm:text-3xl">Build a custom quotation</h1>
      <p className="mt-1 text-sm text-muted-foreground">Combine plot sizes and set a schedule that matches the client’s agreement.</p>
    </header>}

    {leadId&&<div className={sectionClass}>
      {target?<p className="text-sm">Client record: <strong>{target.name}</strong> · {target.agent==='company'?'Company Leads':'Pipeline'}</p>:<p role="status" className="text-sm">{leadQuery.isError||leadQuery.isFetchedAfterMount?'Could not verify this client record. Open the quotation from its Pipeline page.':'Verifying the client record…'}</p>}
      {target&&!canAttach&&<p className="text-sm text-muted-foreground">You can draft a quotation, but you can’t attach it to this client record.</p>}
    </div>}
    <fieldset disabled={downloading||attachStatus==='saving'||attachStatus==='saved'||(!!pendingAttach&&pendingAttach.scope===scope)} className="grid min-w-0 gap-5 border-0 p-0">
    <section className={sectionClass} aria-labelledby="quote-client">
      <h2 id="quote-client" className="mb-3 font-semibold">Estate and client</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Estate template<select className={fieldClass} value={estate} aria-required="true" onChange={e=>setEstateChoice({scope,estate:e.target.value as EstateKey})}>{leadId&&<option value="" disabled>Choose the quotation estate</option>}{ESTATE_KEYS.map(key=><option key={key} value={key}>{commercialEstateName(key)}</option>)}</select></label>
        <label className="text-sm">Client name<input className={fieldClass} maxLength={120} value={boundClient.name} readOnly={Boolean(leadId)} onChange={e=>setClient({...client,name:e.target.value})}/></label>
        <label className="text-sm">Phone (optional)<input type="tel" className={fieldClass} maxLength={40} value={client.contact} onChange={e=>setClient({...client,contact:e.target.value})}/></label>
        <label className="text-sm">Email (optional)<input type="email" className={fieldClass} maxLength={160} value={client.email} onChange={e=>setClient({...client,email:e.target.value})}/></label>
        <label className="text-sm sm:col-span-2">Address (optional)<input className={fieldClass} maxLength={220} value={client.address} onChange={e=>setClient({...client,address:e.target.value})}/></label>
      </div>
    </section>

    <section className={sectionClass} aria-labelledby="quote-plots">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="quote-plots" className="font-semibold">Plots and discounts</h2>
        {!singlePlot&&<button type="button" className={actionClass} disabled={lines.length>=40} onClick={()=>{setLines([...lineDrafts,newLine(sequence)]);setSequence(sequence+1);}}>Add plot line</button>}
      </div>
      <div className="grid gap-3">
        {lines.map((line,i)=><fieldset key={line.id} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4">
          <legend className="px-2 text-xs font-semibold text-muted-foreground">{singlePlot ? line.label : `Plot line ${i+1}`}</legend>
          {!singlePlot&&<label className="text-sm">Size<select className={fieldClass} value={line.preset} onChange={e=>changeSize(line.id,e.target.value)}>
            <option value="custom">Custom dimensions</option>
            <option value="full" disabled={!config}>70 × 100 ft · standard</option>
            {Object.entries(CASH_PLOT_SIZES).map(([key,size])=><option key={key} value={key}>{size.label}</option>)}
          </select></label>}
          <label className="text-sm">Quantity<input inputMode="numeric" className={fieldClass} value={line.quantity} onChange={e=>patch(line.id,{quantity:e.target.value})}/></label>
          <label className="text-sm">Unit price (GHS)<input inputMode="decimal" className={fieldClass} value={line.unitPrice} onChange={e=>patch(line.id,{unitPrice:e.target.value,useCatalogPrice:false})}/></label>
          <label className="text-sm">Discount per plot (GHS)<input inputMode="decimal" className={fieldClass} value={line.discountPerPlot} placeholder="0.00" onChange={e=>patch(line.id,{discountPerPlot:e.target.value})}/></label>
          {line.preset==='custom'&&<label className="text-sm sm:col-span-2">Plot dimensions or description<input className={fieldClass} placeholder="e.g. 170 × 70 ft" value={line.label} maxLength={80} onChange={e=>patch(line.id,{label:e.target.value})}/></label>}
          {lines.length>1&&<button type="button" className={actionClass+' w-fit self-end'} onClick={()=>setLines(lineDrafts.filter(x=>x.id!==line.id))}>Remove plot line</button>}
        </fieldset>)}
      </div>
    </section>

    <section className={sectionClass} aria-labelledby="quote-schedule">
      <h2 id="quote-schedule" className="mb-3 font-semibold">Payment schedule</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Payment method<select className={fieldClass} value={scheduleMode} onChange={e=>setMode(e.target.value as ScheduleInput['mode'])}>
          <option value="cash">Cash payment</option><option value="equal">Equal monthly installments</option><option value="manual" disabled={noDeposit}>Custom monthly installments</option>
        </select></label>
        {mode!=='cash'&&<>
          <label className="text-sm">Payment term<select className={fieldClass} value={months} onChange={e=>changeTerm(Number(e.target.value))}>{Array.from({length:36},(_,i)=><option key={i} value={i+1}>{i+1} {i===0?'month':'months'}</option>)}</select></label>
          <label className="text-sm">Deposit method<select className={fieldClass} value={depositMode} onChange={e=>setDepositMode(e.target.value as typeof depositMode)}><option value="standard">Standard deposit ({config?.defaultDepositPct??30}%)</option><option value="percent">Agreed percentage</option><option value="amount">Agreed amount</option><option value="none">No deposit</option></select></label>
          {noDeposit?<p className="text-sm text-muted-foreground">The full total, including extended payment charges, is split across the selected months.</p>:depositMode==='amount'?<label className="text-sm">Initial deposit (GHS)<input className={fieldClass} inputMode="decimal" value={deposit} onChange={e=>setDeposit(e.target.value)} placeholder="0.00"/></label>:<>
            {depositMode==='percent'&&<label className="text-sm">Deposit percent (%)<input className={fieldClass} inputMode="decimal" value={depositPercent} onChange={e=>setDepositPercent(e.target.value)}/></label>}
            <label className="text-sm">Calculate deposit on<select className={fieldClass} value={depositIncludesInterest?'with':'without'} onChange={e=>setDepositIncludesInterest(e.target.value==='with')}><option value="without">Net price before extended payment charges</option><option value="with">Net price plus extended payment charges</option></select></label>
          </>}
          {canUseSettings&&<label className="text-sm">Extended payment charge source<select className={fieldClass} value={useAgreed?'agreed':'settings'} onChange={e=>setOverrideCompanyInterest(e.target.value==='agreed')}><option value="settings">Quotation Settings (standard full plots)</option><option value="agreed">Agreed extended payment charge</option></select></label>}
          {!useAgreed?<p className="self-end text-sm">Extended payment charge from settings: <strong>{appliedInterest?'GHS '+appliedInterest:'Unavailable'}</strong></p>:<label className="text-sm">Agreed extended payment charge (GHS)<input className={fieldClass} inputMode="decimal" value={financeCharge} onChange={e=>setFinanceCharge(e.target.value)} placeholder="Enter amount or 0" aria-required="true"/></label>}
          {!canUseSettings&&<p className="text-sm text-muted-foreground sm:col-span-2">For these plot sizes or this term, enter the extended payment charge agreed with the client. No rate is applied automatically.</p>}

        </>}
      </div>
      {scheduleMode==='manual'&&<div className="mt-4 grid gap-3 sm:grid-cols-3">{amounts.map((value,i)=><label className="text-sm" key={i}>Month {i+1} amount (GHS)<input className={fieldClass} inputMode="decimal" value={value} onChange={e=>setAmounts(items=>items.map((m,j)=>i===j?e.target.value:m))}/></label>)}</div>}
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
          {quote.months>0&&<p>Extended Payment Charges: {cedis(quote.financeCharge)}</p>}
          <p className="text-lg font-semibold">Final payable: {cedis(quote.grandTotal)}</p>
          {quote.months>0&&<p>Deposit: {cedis(quote.deposit)} · Balance: {cedis(quote.grandTotal-quote.deposit)}</p>}
        </div>
        {quote.months>0&&<table className="my-4 w-full text-left text-sm"><thead><tr className="border-b"><th>Month</th><th>Payment</th><th>Balance</th></tr></thead><tbody>{quote.installments.map(row=><tr key={row.month} className="border-b"><td className="py-1.5">{row.month}</td><td>{cedis(row.amount)}</td><td>{cedis(row.remaining)}</td></tr>)}</tbody></table>}
      </>}
      {quote&&<aside aria-label="Quotation checks" className="rounded-md border p-3 text-sm">
        <p className="font-semibold">Totals and payments reconcile to the pesewa</p>
        {warnings.length>0&&<><p className="mt-1 text-muted-foreground">Confirm these terms before issuing:</p><ul className="mt-1 list-disc space-y-1 pl-5">{listedWarnings.map(code=><li key={code}>{MIXED_REVIEW_WARNINGS[code]}</li>)}</ul></>}
        {process.env.NEXT_PUBLIC_MIXED_QUOTE_GROQ==='enabled'&&!demo&&profile?.active&&warnings.length>0&&
          <div className="mt-3">
            <button type="button" className={actionClass} disabled={aiPending||visibleReview?.usedModel===true} onClick={()=>void requestAiReview()}>{aiPending?'Reviewing…':'Prioritize warnings with Groq'}</button>
            {visibleReview&&<p role="status" className="mt-1 text-muted-foreground">{visibleReview.usedModel?'Groq ranked the existing warnings. Amounts and warnings are unchanged.':'Groq did not rank these warnings. The local checks still apply.'}</p>}
          </div>}
      </aside>}
      {!estate&&<p className="mb-2 text-sm text-muted-foreground">Choose the estate before downloading or saving this proposal.</p>}
      {noDeposit&&quote&&<p className="mb-2 text-sm text-muted-foreground">Quotation only. This option does not create a deal.</p>}
      {convertible && <p className="mb-2 text-sm text-muted-foreground">Start a deal using this exact quote. Name and phone are required. Nothing is saved until you confirm in Pipeline.</p>}
      {quote && lines.length > 1 && lines.some(line => isCashPlotSize(line.preset)) && <p className="mb-2 text-sm text-muted-foreground">
        The PDF keeps every plot line. Pipeline deals can carry only one plot size, so this quotation won’t create or change a deal.
      </p>}
      <div className="flex flex-wrap gap-2">
        {convertible && <button type="button" className={actionClass} disabled={!client.name.trim() || !client.contact.trim()} onClick={() => startDeal(false)}>Start Pipeline deal</button>}
        {convertible && profile?.role === 'manager' && <button type="button" className={actionClass} disabled={!client.name.trim() || !client.contact.trim()} onClick={() => startDeal(true)}>Start Company Lead deal</button>}
        <button type="button" className={primaryClass} disabled={!config||!quote||!estate||!boundClient.name.trim()||downloading||attachStatus==='saving'||(!!leadId&&!target)} onClick={()=>void download()}>{downloading?'Preparing PDF…':'Download quotation PDF'}</button>
        {canAttach&&<button type="button" className={actionClass} disabled={!config||!estate||(!quote&&!pendingAttach)||downloading||attachStatus==='saving'||attachStatus==='saved'} onClick={()=>void saveProposal()}>
          {attachStatus==='saving'?'Saving proposal…':attachStatus==='failed'?'Retry saving this proposal':attachStatus==='saved'?'Proposal saved':'Save as Pipeline proposal'}
        </button>}
        {target&&<Link className={actionClass} href={'/dashboard/'+(workspace==='company'?'company-leads':'pipeline')+'/'+target.id+'?tab=contract'}>Back to client</Link>}
      </div>
      {attachStatus==='failed'&&<p role="alert" className="mt-2 text-sm text-destructive">Couldn’t confirm the save. Retry uses the original prepared PDF and figures, not any updated figures on screen, and won’t create a second copy.</p>}
      {attachStatus==='saved'&&<p role="status" className="mt-2 text-sm">Saved to the client record. The deal balance is unchanged.</p>}
      {attachError&&<p role="alert" className="mt-2 text-sm text-destructive">{attachError}</p>}
      {downloadError&&<p role="alert" className="mt-2 text-sm text-destructive">{downloadError}</p>}
    </section>
  </Container>;
}
