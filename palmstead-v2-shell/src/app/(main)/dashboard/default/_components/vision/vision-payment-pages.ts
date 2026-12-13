import type { SupabaseClient } from "@supabase/supabase-js";

type Period={from:string;to:string};
type Viewer={active:boolean;role:"agent"|"manager";staffKey:string};
export type PaymentTrendRow={id:string;payment_date:string;amount:string|number};
type PaymentPage={data:unknown;count:number|null;error:unknown};
const pageSize=300;
const maxRows=15000;

// Exact total across bounded, consistently ordered requests. Refuse count
// changes or duplicate/missing rows rather than drawing a partial chart.
export async function readCompletePaymentPages(read:(start:number,end:number)=>Promise<PaymentPage>,signal:AbortSignal,max=maxRows) {
  const rows:PaymentTrendRow[]=[];
  let total:number|undefined;
  const seen=new Set<string>();
  for(let offset=0;;offset+=pageSize){
    signal.throwIfAborted();
    const {data,count,error}=await read(offset,offset+pageSize-1);
    signal.throwIfAborted();
    if(error||typeof count!=="number"||!Number.isSafeInteger(count)||count<0||count>max
        || (total!==undefined&&count!==total) || !Array.isArray(data) || data.length!==Math.min(pageSize,count-offset)){
      throw new Error("Monthly sales could not be verified.");
    }
    total=count;
    for(const candidate of data){
      const row=candidate as Partial<PaymentTrendRow>|null;
      if(!row||typeof row.id!=="string"||!row.id||seen.has(row.id)||typeof row.payment_date!=="string"
          || (typeof row.amount!=="number"&&typeof row.amount!=="string"))throw new Error("Monthly sales could not be verified.");
      seen.add(row.id);
      rows.push({id:row.id,payment_date:row.payment_date,amount:row.amount});
    }
    if(rows.length===total)return rows;
  }
}

export function readVisionPaymentRows(client:SupabaseClient,viewer:Viewer,period:Period,signal:AbortSignal) {
  if(!viewer.active||!viewer.staffKey.trim()||viewer.staffKey==="company"||!["agent","manager"].includes(viewer.role)){
    throw new Error("Home reporting is not available for this viewer.");
  }
  return readCompletePaymentPages(async(start,end)=>{
    const q=client.from("payments").select("id,payment_date,amount",{count:"exact"})
      .eq("status","approved").is("voided_at",null).gte("payment_date",period.from).lte("payment_date",period.to);
    if(viewer.role==="agent")q.eq("agent_key",viewer.staffKey);
    return q.order("payment_date").order("id").range(start,end).abortSignal(signal);
  },signal);
}
