import { checkMixedQuotation, prioritizeMixedReview } from './mixedQuoteReview';

const codes=['deep_discount','no_deposit','skipped_month','large_final_payment'] as const;
type Reviewer = {
  apiKey: string;
  authorized: () => Promise<boolean>;
  claimBudget: () => Promise<boolean>;
  transport?: typeof fetch;
};

// Server-only boundary, not mounted as a route. A production caller must
// bind authorization and budget to the authenticated actor, never request
// fields, and claim shared capacity, not an instance-local counter.
export async function reviewMixedQuoteWithGroq(raw:unknown, services:Reviewer) {
  const { material,warnings }=checkMixedQuotation(raw);
  const local={warnings,usedModel:false};
  if(!warnings.length||!services.apiKey)return local;
  try{
    if(!await services.authorized()||!await services.claimBudget())return local;
  }catch{return local;}

  return prioritizeMixedReview(material, async ()=>{
    const send=services.transport??fetch;
    const response=await send('https://api.groq.com/openai/v1/chat/completions',{
      method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),
      headers:{Authorization:'Bearer '+services.apiKey,'Content-Type':'application/json'},
      body:JSON.stringify({
        model:'openai/gpt-oss-120b',max_completion_tokens:600,reasoning_effort:'low',
        messages:[
          {role:'system',content:'Rank which of the provided verified warning codes a staff member should confirm first. Never return a price, discount, quotation approval, or text outside the schema.'},
          {role:'user',content:JSON.stringify({verified_warnings:warnings})},
        ],
        response_format:{type:'json_schema',json_schema:{name:'quotation_review',strict:true,schema:{
          type:'object',properties:{focus:{type:'array',items:{type:'string',enum:codes}}},required:['focus'],additionalProperties:false,
        }}},
      }),
    });
    if(!response.ok||Number(response.headers.get('content-length')||0)>24_000)throw new Error('Groq review unavailable.');
    const content=await response.text();
    if(content.length>24_000)throw new Error('Groq review reply exceeds limits.');
    const reply=JSON.parse(content) as {choices?:{finish_reason?:string;message?:{content?:string}}[]};
    const choice=reply.choices?.[0];
    const text=choice?.message?.content;
    if(choice?.finish_reason!=='stop'||typeof text!=='string'||text.length>1000)throw new Error('Groq review incomplete.');
    return JSON.parse(text);
  });
}
