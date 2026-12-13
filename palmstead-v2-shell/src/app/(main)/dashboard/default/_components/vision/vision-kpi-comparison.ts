import type {HomeDateScope} from "./reference-period";

const monthShort=new Intl.DateTimeFormat("en-GH",{month:"short",timeZone:"Africa/Accra"});
const percentFormat=new Intl.NumberFormat("en-GH",{style:"percent",signDisplay:"exceptZero",maximumFractionDigits:1});

export function visionComparisonPeriodLabel(period:HomeDateScope,currentStart:string):string {
  const start=new Date(period.from+"T00:00:00Z");
  const end=new Date(period.to+"T00:00:00Z");
  const month=monthShort.format(start);
  const year=start.getUTCFullYear();
  const finalDay=new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()+1,0)).getUTCDate();
  const sameYear=year===Number(currentStart.slice(0,4));
  const dayStart=start.getUTCDate(),dayEnd=end.getUTCDate();
  const isWholeMonth=dayStart===1&&dayEnd===finalDay;
  if(isWholeMonth)return month+(sameYear?"":" "+year);
  return month+" "+(dayStart===dayEnd?dayStart:dayStart+"–"+dayEnd)+(sameYear?"":" "+year);
}

// Compare integers (a count or currency minor units). Never convert a missing
// value or a non-positive denominator into a percentage.
export function formatVisionKpiComparison(current:number|undefined,previous:number|undefined,priorLabel:string) {
  if(current===undefined||previous===undefined||!Number.isSafeInteger(current)||!Number.isSafeInteger(previous))return undefined;
  const change=current-previous;
  if(!Number.isSafeInteger(change))return undefined;
  if(change===0)return {hint:"No change vs "+priorLabel,percent:previous>0?0:undefined};
  if(previous<=0)return {hint:"No baseline in "+priorLabel,percent:undefined};
  const percent=100*change/previous;
  // Avoid a decorative +0% or -0% for a genuine small change.
  const signed=Math.abs(percent)<0.05?(percent>0?"+<0.1%":"−<0.1%"):percentFormat.format(percent/100);
  return {hint:(percent>0?"↑ ":"↓ ")+signed+" vs "+priorLabel,percent};
}
