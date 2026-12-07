import { defaultPeriodFilter, type PeriodFilter } from "../../../shared/lib/engagementPeriod";

function validDay(value:string) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day=new Date(value+"T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0,10)===value;
}

export function readPipelineReportingPeriod(value:string|null, fallback=defaultPeriodFilter()):PeriodFilter {
  if(!value) return fallback;
  const custom=/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(value);
  if(custom) {
    const [,from,to]=custom;
    if(!validDay(from)||!validDay(to)||from>to) return fallback;
    return {granularity:"custom",year:Number(from.slice(0,4)),month:Number(from.slice(5,7)),from,to};
  }
  const period=/^(\d{4})(?:-(0[1-9]|1[0-2]))?$/.exec(value);
  if(!period||Number(period[1])<1900) return fallback;
  return {granularity:"month",year:Number(period[1]),month:period[2]?Number(period[2]):"all"};
}

export function writePipelineReportingPeriod(search:URLSearchParams,next:PeriodFilter,cohort:boolean) {
  const updated=new URLSearchParams(search);
  const year=String(next.year);
  const value=next.granularity==="custom"&&next.from&&next.to&&validDay(next.from)&&validDay(next.to)&&next.from<=next.to
    ? `${next.from}..${next.to}`
    : next.month==="all" || next.granularity==="year" ? year : `${year}-${String(next.month).padStart(2,"0")}`;
  updated.set("view","dashboard");
  updated.set("report",value);
  if(cohort) updated.set("balanceScope","added");
  else updated.delete("balanceScope");
  return updated;
}
