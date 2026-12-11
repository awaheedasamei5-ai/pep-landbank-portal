import { checkMixedQuotation } from './review-core.ts';
import { reviewMixedQuoteWithGroq } from './groq.ts';

export type QuoteReviewService = {
  originAllowed:(origin:string)=>boolean;
  identify:(token:string)=>Promise<string|null>;
  claim:(actor:string)=>Promise<boolean>;
  apiKey:string;
  transport?:typeof fetch;
};

export function makeQuoteReviewHandler(service:QuoteReviewService) {
  return async (request:Request)=>{
    const origin=request.headers.get('origin');
    if(origin&&!service.originAllowed(origin))return new Response(null,{status:403});
    const headers:Record<string,string>={'Cache-Control':'no-store','Content-Type':'application/json','Vary':'Origin'};
    if(origin)Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type'});
    const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(request.method!=='POST')return reply({error:'Method not allowed.'},405);
    if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return reply({error:'Expected a JSON quotation.'},415);
    const auth=request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i);
    if(!auth)return reply({error:'Sign in to use quotation review.'},401);
    let actor:string|null;
    try{actor=await service.identify(auth[1]);}catch{return reply({error:'Could not verify the session.'},503);}
    if(!actor)return reply({error:'Quotation review is for active staff.'},403);
    if(!request.body||Number(request.headers.get('content-length')||0)>8192)return reply({error:'Quotation payload too large or unavailable.'},413);
    let raw:unknown;
    try {
      const reader=request.body.getReader(),decoder=new TextDecoder();
      let size=0,body='';
      for(;;){
        const chunk=await reader.read();
        if(chunk.done)break;
        size+=chunk.value.byteLength;
        if(size>8192){void reader.cancel().catch(()=>{});return reply({error:'Quotation payload too large.'},413);}
        body+=decoder.decode(chunk.value,{stream:true});
      }
      raw=JSON.parse(body+decoder.decode());
      checkMixedQuotation(raw);
    }catch{return reply({error:'The quotation does not reconcile or contains unsupported fields.'},422);}
    const result=await reviewMixedQuoteWithGroq(raw,{
      apiKey:service.apiKey,authorized:async()=>true,claimBudget:()=>service.claim(actor),transport:service.transport,
    });
    return reply(result);
  };
}
