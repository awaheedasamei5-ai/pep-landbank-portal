import { createClient } from 'npm:@supabase/supabase-js@2';
import { makeQuoteReviewHandler } from './handler.ts';

const allowedOrigin=Deno.env.get('MIXED_QUOTE_REVIEW_ORIGIN')||'https://palmstead-v2-shell.vercel.app';
const db=createClient(Deno.env.get('SUPABASE_URL')??'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'',{
  auth:{persistSession:false,autoRefreshToken:false},
});

Deno.serve(makeQuoteReviewHandler({
  apiKey:Deno.env.get('GROQ_API_KEY')??'',
  originAllowed:(origin)=>origin===allowedOrigin,
  async identify(token){
    const {data,error}=await db.auth.getUser(token);
    if(error||!data.user)return null;
    const profile=await db.from('profiles').select('id').eq('id',data.user.id).eq('active',true).in('role',['manager','agent']).maybeSingle();
    if(profile.error)throw profile.error;
    return profile.data?.id??null;
  },
  async claim(actor){
    const {data,error}=await db.rpc('claim_mixed_quote_review',{p_actor:actor});
    if(error)throw error;
    return data===true;
  },
}));
