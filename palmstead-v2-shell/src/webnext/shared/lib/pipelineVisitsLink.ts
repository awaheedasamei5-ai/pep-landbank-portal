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
type PipelineVisitRange = NonNullable<ReturnType<typeof pipelineVisitRange>>;
export type PipelineVisitContext = { range: PipelineVisitRange; staffKey?: string };

function pipelineVisitParams(range: PipelineVisitRange, staffKey?: string) {
  const search = new URLSearchParams({ fromPipeline: 'attended', from: range.from, to: range.to });
  if (staffKey) search.set('agent', staffKey);
  return search;
}

export function pipelineVisitsHref(range: PipelineVisitRange, staffKey?: string) {
  return `/dashboard/site-visits?${pipelineVisitParams(range, staffKey)}`;
}

export function pipelineVisitDetailHref(visitId: string, range?: PipelineVisitRange | null, staffKey?: string) {
  const path = `/dashboard/site-visits/${encodeURIComponent(visitId)}`;
  return range ? `${path}?${pipelineVisitParams(range, staffKey)}` : path;
}

/** Carry only structured, validated filters, never a caller-supplied return URL. */
export function pipelineVisitBackContext(search: Pick<URLSearchParams, 'get'>, role?: string): PipelineVisitContext | null {
  const range = pipelineVisitRange(search);
  if (!range) return null;
  const staffKey = role === 'manager' ? search.get('agent') : null;
  if (staffKey && !/^[A-Za-z0-9][A-Za-z0-9._@-]{0,119}$/.test(staffKey)) return null;
  return staffKey ? { range, staffKey } : { range };
}
