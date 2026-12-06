// Run only against a new loopback Supabase stack. This uses real Auth, REST,
// database and Storage; Node supplies only the Edge handler's Deno.serve hook.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const [statusFile, psql] = process.argv.slice(2);
const env = Object.fromEntries(readFileSync(statusFile,'utf8').split(/\r?\n/).map(line => {
  const m=line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)=(?:"([^"]*)"|'([^']*)'|([^\s]+))\s*$/);
  return m ? [m[1],m[2]??m[3]??m[4]] : ['', ''];
}));
const url=env.API_URL??env.GATEWAY_URL??env.SUPABASE_URL;
const dbUrl=env.DB_URL??env.DATABASE_URL??env.POSTGRES_URL;
const anon=env.ANON_KEY??env.SUPABASE_ANON_KEY??env.PUBLISHABLE_KEY;
const service=env.SERVICE_ROLE_KEY??env.SUPABASE_SERVICE_ROLE_KEY??env.SECRET_KEY;
assert.ok(url && dbUrl && anon && service && psql,'Local stack did not export all test connections.');
assert.ok(['127.0.0.1','localhost'].includes(new URL(url).hostname));
assert.ok(['127.0.0.1','localhost'].includes(new URL(dbUrl).hostname));
const origin='http://127.0.0.1:29031';
const headers=(key,token=key)=>({apikey:key,authorization:'Bearer '+token,'content-type':'application/json'});
function sql(input, args=[]) {
 return execFileSync(psql,[dbUrl,'--no-psqlrc','-v','ON_ERROR_STOP=1','-qAt',...args],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
}
async function createActor(role) {
 const email = 'quotation-fixture-'.concat(role,'-',crypto.randomUUID(),'@example.invalid');
 const password = 'FixtureOnly-'+crypto.randomUUID();
 const made=await fetch(url+'/auth/v1/admin/users',{method:'POST',headers:headers(service),
   body:JSON.stringify({email,password,email_confirm:true})});
 assert.equal(made.ok,true,'Could not create fictional Auth role.');
 const profile=await made.json();
 const signed=await fetch(url+'/auth/v1/token?grant_type=password',{method:'POST',headers:headers(anon),
   body:JSON.stringify({email,password})});
 assert.equal(signed.ok,true,'Could not authenticate fictional role.');
 return {id:profile.id,token:(await signed.json()).access_token};
}
try {
 assert.equal(sql("select to_regclass('public.profiles') is null and to_regclass('public.leads') is null;"),'t','Refusing a non-fresh database.');
 const manager=await createActor('manager'), staff=await createActor('staff');
 const outside=await createActor('second-manager');
 const lead=crypto.randomUUID(), otherLead=crypto.randomUUID(), request=crypto.randomUUID();
 sql(`
 create table public.profiles(id uuid primary key, agent_key text, role text, active boolean);
 create table public.leads(id uuid primary key, agent_key text, version integer, deleted_at timestamptz);
 insert into public.profiles values (:'manager','fixture-manager','manager',true),(:'staff','fixture-owner','agent',true),(:'outside','fixture-second-manager','manager',true);
 insert into public.leads values (:'lead','fixture-owner',7,null),(:'other','fixture-other',4,null);
 `,['-v','manager='+manager.id,'-v','staff='+staff.id,'-v','outside='+outside.id,'-v','lead='+lead,'-v','other='+otherLead]);
 sql(readFileSync(new URL('../docs/prototypes/private-pipeline-quotation-archive.sql',import.meta.url),'utf8'));
 const bucket=await fetch(url+'/storage/v1/bucket',{
   method:'POST',headers:headers(service),body:JSON.stringify({
     id:'pipeline-quotation-originals',name:'pipeline-quotation-originals',public:false,
     file_size_limit:2097152,allowed_mime_types:['application/pdf']
   })
 });
 assert.equal(bucket.ok,true,'Official Storage API did not provision the private PDF bucket.');
 assert.equal(sql("select not public and file_size_limit = 2097152 and allowed_mime_types = array['application/pdf'] from storage.buckets where id='pipeline-quotation-originals';"),'t');
 // Include a permissive policy like ones that can coexist on a shared project.
 // The archive's restrictive policy must still hold.
 sql("create policy fixture_generic_object_read on storage.objects for select to authenticated using (true);");
 sql("notify pgrst, 'reload schema';");
 await new Promise(r=>setTimeout(r,550));
 let handle;
 const localValues={SUPABASE_URL:url,SUPABASE_ANON_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:service,PALMSTEAD_QUOTATION_ARCHIVE_ORIGIN:origin};
 globalThis.Deno={serve(fn){handle=fn;},env:{get:key=>localValues[key]}};
 await import('../supabase/functions/private-quotation-original/handler.mjs');
 const call=(actor,body)=> handle(new Request(url+'/functions/v1/private-quotation-original',{
   method:'POST',headers:{origin,authorization:'Bearer '+actor.token,'content-type':'application/json'},
   body:JSON.stringify(body)
 }));
 const pdf=new TextEncoder().encode('%PDF-1.4\nFictional quotation role check only.\n');
 const hash=Buffer.from(await crypto.subtle.digest('SHA-256',pdf)).toString('hex');
 const payload={operation:'save',lead_id:lead,actor_id:manager.id,expected_owner:'fixture-owner',source_lead_version:7,
   request_id:request,pdf_base64:Buffer.from(pdf).toString('base64'),sha256:hash};
 const deniedSave=await call(staff,{...payload,actor_id:staff.id});
 assert.equal(deniedSave.status,403);
 assert.equal(sql('select count(*) from app_quotation_private.versions;'),'0');
 assert.equal((await call(manager,payload)).status,403,'Empty pilot scope must keep saves off.');
 sql("insert into app_quotation_private.pilot_access values (:'manager',:'lead');",['-v','manager='+manager.id,'-v','lead='+lead]);
 const canUse = (actor,id=lead)=>fetch(url+'/rest/v1/rpc/can_use_pipeline_quotation_pilot',{
   method:'POST',headers:headers(anon,actor.token),body:JSON.stringify({p_lead_id:id})
 }).then(async res=>{assert.equal(res.ok,true);return res.json();});
 assert.equal(await canUse(manager),true);
 assert.equal(await canUse(manager,otherLead),false);
 assert.equal(await canUse(outside),false);
 assert.equal(await canUse(staff),false);
 const saved=await call(manager,payload);
 assert.equal(saved.status,200,'Provider did not confirm the fictional Manager archive save.');
 const [version]=await saved.json();
 assert.equal(version.content_sha256,hash);
 assert.equal(version.version_no,1);
 const retry=await call(manager,payload);
 assert.equal(retry.status,200);
 assert.equal((await retry.json())[0].archive_id,version.archive_id);
 assert.equal(sql('select count(*) from app_quotation_private.versions where object_id is not null;'),'1');
 assert.equal(sql("select count(*) from storage.objects where bucket_id='pipeline-quotation-originals';"),'1');
 const read={operation:'read',lead_id:lead,archive_id:version.archive_id};
 assert.equal((await call(staff,read)).status,403);
 assert.equal((await call(outside,read)).status,403,'A manager not on the pilot cannot read.');
 assert.equal((await call(outside,{...payload,actor_id:outside.id})).status,403,'A manager not on the pilot cannot save.');
 assert.equal((await call(manager,{...payload,lead_id:otherLead})).status,403,'An unapproved client cannot be used in the pilot.');
 assert.equal((await call(manager,{...read,lead_id:otherLead})).status,403);
 for(const role of [manager,staff,{token:anon}]){
   const direct=await fetch(url+'/storage/v1/object/pipeline-quotation-originals/'+lead+'/'+version.archive_id+'.pdf',{headers:headers(anon,role.token)});
   assert.equal(direct.ok,false,'Direct document download must not be available.');
   const signed = await fetch(url+'/storage/v1/object/sign/pipeline-quotation-originals/'+lead+'/'+version.archive_id+'.pdf',{
     method:'POST',headers:headers(anon,role.token),body:JSON.stringify({expiresIn:60})
   });
   assert.equal(signed.ok,false,'Direct signed links must not be available.');
 }
 const opened=await call(manager,read);
 assert.equal(opened.status,200);
 const [copy]=await opened.json();
 assert.deepEqual(Buffer.from(copy.pdf_base64,'base64'),Buffer.from(pdf));
 assert.equal(copy.storage_object_id,undefined);
 const list = actor=>fetch(url+'/rest/v1/rpc/list_pipeline_quotation_versions',{method:'POST',headers:headers(anon,actor.token),body:JSON.stringify({p_lead_id:lead})});
 assert.equal((await list(staff)).ok,false);
 assert.equal((await list(manager)).ok,true);
 sql("update public.profiles set active=false where id=:'manager';",['-v','manager='+manager.id]);
 assert.equal((await call(manager,read)).status,403,'An existing login cannot outlast revoked Management access.');
 assert.equal((await list(manager)).ok,false);
 sql("update public.profiles set active=true where id=:'manager';",['-v','manager='+manager.id]);
 sql("delete from app_quotation_private.pilot_access where manager_id=:'manager' and lead_id=:'lead';",['-v','manager='+manager.id,'-v','lead='+lead]);
 assert.equal((await call(manager,read)).status,403,'Removing the pilot pair disables access immediately.');
 assert.equal((await call(manager,payload)).status,403);
 assert.equal(await canUse(manager),false);
 sql("insert into app_quotation_private.pilot_access values (:'manager',:'lead');",['-v','manager='+manager.id,'-v','lead='+lead]);
 sql("update public.leads set deleted_at=now() where id=:'lead';",['-v','lead='+lead]);
 assert.equal((await call(manager,read)).status,403);
 assert.equal(sql("select count(*) from storage.objects where bucket_id='pipeline-quotation-originals';"),'1');
 console.log('PASS real local Auth, REST, Postgres and Storage: Management save/read, Staff denied, retry, direct bucket denial, archived record retained.');
} catch(e) {
 console.error('Isolated provider check failed:',e.code??e.name, e.message);
 process.exitCode=1;
}
