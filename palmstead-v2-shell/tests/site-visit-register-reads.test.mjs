import test from 'node:test';
import assert from 'node:assert/strict';
import {readVisitRegister} from '../src/webnext/features/site-visits/lib/readVisitRegister.ts';

test('a server row cap below the requested page size does not truncate the register', async()=>{
  const rows=Array.from({length:1007},(_,i)=>({id:String(i+1)}));
  const starts=[];
  const visible=await readVisitRegister(async(from,through)=>{
    starts.push(from); return {count:rows.length,data:rows.slice(from,Math.min(from+361,through+1)),error:null};
  },row=>row.id);
  assert.deepEqual(starts,[0,361,722]);
  assert.deepEqual(visible,rows);
});

test('read failure, changing results or repeated IDs never look like an empty register', async()=>{
  assert.deepEqual(await readVisitRegister(async()=>({data:[],count:0,error:null}),row=>row),[]);
  await assert.rejects(()=>readVisitRegister(async()=>({data:null,count:null,error:new Error('bad connection')}),row=>row),/bad connection/);
  await assert.rejects(()=>readVisitRegister(async()=>({data:[],count:2,error:null}),row=>row),/could not be verified/);
  await assert.rejects(()=>readVisitRegister(async()=>({data:['same'],count:2,error:null}),row=>row),/changed/);
  await assert.rejects(()=>readVisitRegister(async(from)=>({data:['one'],count:from?3:2,error:null}),row=>row),/could not be verified/);
});
