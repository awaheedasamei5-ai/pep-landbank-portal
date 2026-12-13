import type { SupabaseClient } from "@supabase/supabase-js";

const DAY_MS = 86_400_000;
const LIMIT = 500;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const format = (n: number) => new Date(n).toISOString().slice(0,10);

export function operationWeekBounds(today: string) {
  if (!DATE.test(today)) throw new Error("Invalid Ghana day.");
  const t = Date.parse(today+"T00:00:00Z");
  if (!Number.isFinite(t) || format(t)!==today) throw new Error("Invalid Ghana day.");
  const weekday = (new Date(t).getUTCDay()+6)%7;
  const monday = t-weekday*DAY_MS;
  const dates = Array.from({length:5},(_,n)=>format(monday+n*DAY_MS));
  return { from:dates[0], through:dates[Math.min(weekday,4)], weekdaysElapsed:Math.min(weekday+1,5), dates };
}

type TaskStatus = {id:string; assigned_to:string; item_date:string; status:"open"|"done"};
type WeekDay = {day:string; scheduled:number; closed:number; state:"unscheduled"|"open"|"closed"|"ahead"};
export type OperationWeek = {from:string; through:string; weekdaysElapsed:number; closedDays:number; scheduledDays:number; days:WeekDay[]};

export function summarizeOperationWeek(bounds: ReturnType<typeof operationWeekBounds>, staffKey: string, data: unknown, count: number|null): OperationWeek {
  if(!staffKey.trim()||staffKey==="company"||!Array.isArray(data)||!Number.isInteger(count)||count!==data.length||data.length>LIMIT)
    throw new Error("The weekly schedule is incomplete.");
  const days:WeekDay[]=bounds.dates.map(day=>({day,scheduled:0,closed:0,state:day<=bounds.through?"unscheduled":"ahead"}));
  const calendar=new Map(days.map(day=>[day.day,day]));
  const ids = new Set<string>();
  for (const row of data as Partial<TaskStatus>[]) {
    if(!row||typeof row.id!=="string"||!row.id.trim()||ids.has(row.id)||row.assigned_to!==staffKey||typeof row.item_date!=="string"||
      row.item_date<bounds.from||row.item_date>bounds.through||!calendar.has(row.item_date)||(row.status!=="open"&&row.status!=="done"))
      throw new Error("A weekly schedule row failed verification.");
    ids.add(row.id);
    const c=calendar.get(row.item_date)!;
    c.scheduled++;
    if(row.status==="done")c.closed++;
  }
  for(const day of days) if(day.scheduled>0)day.state=day.closed===day.scheduled?"closed":"open";
  return {from:bounds.from,through:bounds.through,weekdaysElapsed:bounds.weekdaysElapsed,
    closedDays:days.filter(d=>d.state==="closed").length,scheduledDays:days.filter(d=>d.scheduled>0).length,days};
}

export const operationWeekKey=(staffKey:string,day:string)=>["myTodos","home-operation-week",staffKey,day] as const;

export async function readOperationWeek(client:SupabaseClient,staffKey:string,day:string,signal:AbortSignal):Promise<OperationWeek>{
  const bounds=operationWeekBounds(day);
  if(!staffKey.trim()||staffKey==="company")throw new Error("A staff account is required.");
  signal.throwIfAborted();
  const {data,count,error}=await client.from("op_todos").select("id,assigned_to,item_date,status",{count:"exact"})
    .eq("assigned_to",staffKey).gte("item_date",bounds.from).lte("item_date",bounds.through)
    .in("status",["open","done"]).order("item_date").order("id").range(0,LIMIT-1).abortSignal(signal);
  signal.throwIfAborted();
  if(error)throw new Error("The weekly schedule could not be loaded.");
  return summarizeOperationWeek(bounds,staffKey,data,count);
}
