import { verifyMixedQuoteOriginal, type MixedQuoteOriginal } from './mixedQuoteOriginal';
import { requireSupabase } from '@/lib/supabase.client';
import { decodeMixedSnapshot, type MixedQuoteSnapshot } from './mixedQuoteSnapshot';

export async function listMixedQuoteProposals(leadId: string, signal: AbortSignal) {
  const {data,error}=await requireSupabase().from('pipeline_quotation_proposals')
    .select('id,created_at,snapshot').eq('lead_id',leadId)
    .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(20).abortSignal(signal);
  if(error)throw error;
  return (data??[]).map(row=>({id:String(row.id),createdAt:String(row.created_at),...decodeMixedSnapshot(row.snapshot)}));
}

export async function attachMixedQuoteProposal(id:string, leadId:string, snapshot:MixedQuoteSnapshot, original:MixedQuoteOriginal) {
  const db=requireSupabase();
  const {error}=await db.from('pipeline_quotation_proposals')
    .upsert({id,lead_id:leadId,snapshot,original_pdf:original.hex},{onConflict:'id',ignoreDuplicates:true});
  if(error)throw error;
  const result=await db.from('pipeline_quotation_proposals').select('id,lead_id,snapshot,original_sha256').eq('id',id).eq('lead_id',leadId).maybeSingle();
  if(result.error)throw result.error;
  if(!result.data||result.data.id!==id||result.data.lead_id!==leadId||result.data.original_sha256!==original.sha256||JSON.stringify(decodeMixedSnapshot(result.data.snapshot).saved)!==JSON.stringify(snapshot)){
    throw new Error('The saved quotation could not be confirmed.');
  }
}


export async function getMixedQuoteOriginal(id: string, leadId: string) {
  const {data,error}=await requireSupabase().from('pipeline_quotation_proposals')
    .select('id,lead_id,original_pdf,original_sha256').eq('id',id).eq('lead_id',leadId).maybeSingle();
  if(error)throw error;
  if(!data||data.id!==id||data.lead_id!==leadId) throw new Error('The original quotation is no longer available.');
  return verifyMixedQuoteOriginal(data.original_pdf,data.original_sha256);
}
