import { z } from 'zod';
import type { MixedQuote } from './mixedQuotation';

const minor=z.string().regex(/^(0|[1-9][0-9]{0,21})$/);
const material=z.object({
  lines:z.array(z.object({quantity:z.number().int().min(1).max(9999),unit:minor,discount:minor}).strict()).min(1).max(40),
  interest:minor,deposit:minor,total:minor,months:z.number().int().min(0).max(36),
  payments:z.array(minor).max(36),
}).strict();
export type MixedReviewMaterial=z.infer<typeof material>;

// Deliberate field allowlist: never pass through snapshots, descriptions,
// client details, estate, lead IDs, bank details, logos, or internal notes.
export function mixedReviewMaterial(quote: MixedQuote): MixedReviewMaterial {
  return material.parse({
    lines:quote.lines.map(l=>({quantity:l.quantity,unit:String(l.unitPrice),discount:String(l.discountPerPlot)})),
    interest:String(quote.financeCharge),deposit:String(quote.deposit),total:String(quote.grandTotal),
    months:quote.months,payments:quote.installments.map(r=>String(r.amount)),
  });
}

export const MIXED_REVIEW_WARNINGS = {
  deep_discount:'At least one plot is discounted by 50% or more. Confirm the discount was agreed.',
  no_deposit:'No deposit is shown for this installment quote. Confirm that was agreed.',
  skipped_month:'At least one month has no scheduled payment. Confirm the gap was intended.',
  large_final_payment:'More than half the remaining balance is due in the final month. Confirm the client agreed to that schedule.',
} as const;
const code=z.enum(['deep_discount','no_deposit','skipped_month','large_final_payment']);
export type ReviewWarning=keyof typeof MIXED_REVIEW_WARNINGS;
const output=z.object({focus:z.array(code).max(4)}).strict();

export function checkMixedQuotation(raw:unknown) {
  const m=material.parse(raw), zero=BigInt(0);
  let net=zero;
  let deep=false;
  for(const line of m.lines){
    const unit=BigInt(line.unit),discount=BigInt(line.discount);
    if(unit<=zero||discount>unit)throw new Error('A plot price or discount is invalid.');
    if(discount*BigInt(2)>=unit)deep=true;
    net+=(unit-discount)*BigInt(line.quantity);
  }
  const interest=BigInt(m.interest),deposit=BigInt(m.deposit),total=BigInt(m.total);
  const payments=m.payments.map(BigInt), installmentSum=payments.reduce((sum,p)=>sum+p,zero);
  if(total!==net+interest||payments.length!==m.months||
    (m.months===0&&(interest!==zero||deposit!==zero))||
    (m.months>0&&(deposit>=total||deposit+installmentSum!==total))) {
    throw new Error('This quotation does not reconcile to the pesewa.');
  }
  const warnings:ReviewWarning[]=[];
  if(deep)warnings.push('deep_discount');
  if(m.months>0&&deposit===zero)warnings.push('no_deposit');
  if(m.months>0&&payments.some(p=>p===zero))warnings.push('skipped_month');
  if(m.months>1&&payments[payments.length-1]*BigInt(2)>installmentSum)warnings.push('large_final_payment');
  return {material:m,warnings};
}

// Optional server-side model can only prioritize independently verified
// flags. Timeout, hallucinations, or malformed output never change totals
// or erase local warnings. There is intentionally no provider call here.
export async function prioritizeMixedReview(raw:unknown, review:(input:MixedReviewMaterial)=>Promise<unknown>) {
  const check=checkMixedQuotation(raw);
  if(!check.warnings.length)return {warnings:check.warnings,usedModel:false};
  try{
    const suggested=output.parse(await review(check.material)).focus;
    const verified=[...new Set(suggested.filter(c=>check.warnings.includes(c)))];
    const downranked=check.warnings.filter(c=>!verified.includes(c));
    return {warnings:[...verified,...downranked],usedModel:verified.length>0};
  }catch{
    return {warnings:check.warnings,usedModel:false};
  }
}
