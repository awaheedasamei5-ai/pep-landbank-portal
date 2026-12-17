import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createClient} from '@supabase/supabase-js';
import {linkedBookingLeadUnchanged,readLinkedBookingLead} from '../src/webnext/features/site-visits/lib/linkedBookingLead.ts';

const id='b0000000-0000-4000-8000-000000000003';
const previous={id,agent:'company',name:'Fictional Client',contact:'0200000123'};

test('the booking is invalidated by changed identity, owner, full phone number or missing row',()=>{
  assert.equal(linkedBookingLeadUnchanged(previous,{...previous,name:' Fictional Client '}),true);
  assert.equal(linkedBookingLeadUnchanged(previous,null),false);
  for(const difference of [{id:'other'},{name:'Another Client'},{agent:'staff-a'},{contact:'233200000123'},{contact:'0200000124'}]){
    assert.equal(linkedBookingLeadUnchanged(previous,{...previous,...difference}),false);
  }
});

test('loading and submit verification query only the exact active lead, with no wider lookup',async()=>{
  const signal=new AbortController().signal;
  let count=0;
  const db=createClient('http://127.0.0.1:21569','fixture',{global:{fetch:async(url,init)=>{
    const query=new URL(url).searchParams;
    assert.equal(new URL(url).pathname,'/rest/v1/leads');
    assert.equal(query.get('select'),'id,name,contact,agent_key');
    assert.equal(query.get('id'),'eq.'+id);
    assert.equal(query.get('deleted_at'),'is.null');
    assert.equal(init.signal,signal);
    ++count;
    if(count===3)return Response.json([]);
    if(count===4)return Response.json({message:'fixture unavailable'},{status:400});
    return Response.json([{id,name:previous.name,contact:count===1?previous.contact:'0550000123',agent_key:'company'}]);
  }},auth:{persistSession:false,autoRefreshToken:false}});
  assert.deepEqual(await readLinkedBookingLead(db,id,signal),previous);
  assert.equal(linkedBookingLeadUnchanged(previous,await readLinkedBookingLead(db,id,signal)),false);
  assert.equal(await readLinkedBookingLead(db,id,signal),null);
  await assert.rejects(()=>readLinkedBookingLead(db,id,signal),(e)=>e.message==='fixture unavailable');
  assert.equal(count,4);
});
