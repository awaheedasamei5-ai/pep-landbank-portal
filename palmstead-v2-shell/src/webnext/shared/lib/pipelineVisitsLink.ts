const isoPattern=/^\d{4}-\d{2}-\d{2}$/;
function isDay(value:string|null):value is string {
  if(!value||!isoPattern.test(value)) return false;
  const time=new Date(value+"T00:00:00Z");
  return Number.isFinite(time.getTime()) && time.toISOString().slice(0,10)===value;
}
export function pipelineVisitRange(search:Pick<URLSearchParams,"get">) {
  if(search.get("fromPipeline")!=="attended") return null;
  const from=search.get("from"),to=search.get("to");
  return isDay(from)&&isDay(to)&&from<=to ? {from,to}:null;
}
export function pipelineVisitsHref(range:{from:string;to:string}, staffKey?:string, leadCohort=false) {
  const search=new URLSearchParams({fromPipeline:"attended",from:range.from,to:range.to});
  if(staffKey)search.set("agent",staffKey);
  if(leadCohort)search.set("balanceScope","added");
  return `/dashboard/site-visits?${search}`;
}

export function pipelineVisitReturnHref(range:{from:string;to:string}, staffKey?:string|null, leadCohort=false) {
  const search=new URLSearchParams({view:"dashboard",report:`${range.from}..${range.to}`});
  if(staffKey)search.set("agent",staffKey);
  if(leadCohort)search.set("balanceScope","added");
  return `/dashboard/pipeline?${search}`;
}
