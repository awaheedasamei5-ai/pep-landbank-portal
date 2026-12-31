import assert from "node:assert/strict";
import {test} from "node:test";
import {readMonthlyRegisterPage,monthlyRegisterCursorFilter,completeMonthlyInstallments} from "../src/app/(main)/dashboard/finance/_components/monthly-plan-register.ts";
const id=n=>"ff101010-1234-4abc-8010-"+String(n).padStart(12,"0");
const facts=Array.from({length:1001},(_,i)=>({id:id(i+1),created_at:"2026-12-31T12:00:00.123456+00:00"}));
test("keyset history walks all 1001 tied schedules with cap 17 and no duplicates",async()=>{
  let reads=0,cursor=null,all=[];
  const load=async (after,limit)=>{
    reads++;
    const rows=facts.filter(r=>!after||r.id>after.id);
    return {data:rows.slice(0,Math.min(17,limit)),count:rows.length,error:null};
  };
  do {const p=await readMonthlyRegisterPage(load,cursor);all.push(...p.rows);assert.equal(p.olderCount,1001-all.length);cursor=p.next;} while(cursor);
  assert.deepEqual(all,facts);assert.equal(reads,61);
});
test("timestamps with distinct microseconds and offsets retain exact database order",async()=>{
 const rows=[
  {id:id(2),created_at:"2026-12-31T12:00:00.123456+00:00"},
  {id:id(1),created_at:"2026-12-31T13:00:00.123455+01:00"},
  {id:id(3),created_at:"2026-12-31T12:00:00.123455Z"},
 ];
 const p=await readMonthlyRegisterPage(async()=>({data:rows,count:3,error:null}),null);
 assert.equal(p.rows.length,3);
 assert.equal(monthlyRegisterCursorFilter(rows[0]),"created_at.lt.2026-12-31T12:00:00.123456+00:00,and(created_at.eq.2026-12-31T12:00:00.123456+00:00,id.gt."+id(2)+")");
});
test("count drift, premature empty, duplicate, wrong order, malformed ID, missing count and errors fail closed",async()=>{
 let i=0;
 await assert.rejects(readMonthlyRegisterPage(async()=>++i===1?{data:facts.slice(0,17),count:1001,error:null}:{data:facts.slice(17,34),count:985,error:null},null),/changed/);
 for(const [data,count] of [[[],1],[[facts[0],facts[0]],2],[[facts[1],facts[0]],2],[[{...facts[0],id:"invalid"}],1],[[facts[0]],null]]){
  await assert.rejects(readMonthlyRegisterPage(async()=>({data,count,error:null}),null));
 }
 await assert.rejects(readMonthlyRegisterPage(async()=>({data:null,count:null,error:new Error("unavailable")}),null),/unavailable/);
 const c=new AbortController();let calls=0;
 await assert.rejects(readMonthlyRegisterPage(async()=>{calls++;c.abort();return {data:facts.slice(0,17),count:1001,error:null}},null,c.signal),/cancelled/);
 assert.equal(calls,1);
});
test("partial or malformed instalments never become authoritative zero remaining",()=>{
 const rows=Array.from({length:6},(_,i)=>({id:id(i+1),installment_no:i+1,status:i===0?"paid":"scheduled",due_amount:5000,paid_amount:i===0?5000:0}));
 assert.equal(completeMonthlyInstallments(6,rows),true);
 assert.equal(completeMonthlyInstallments(6,[]),false);
 assert.equal(completeMonthlyInstallments(6,rows.slice(0,5)),false);
 assert.equal(completeMonthlyInstallments(6,[...rows.slice(0,5),rows[0]]),false);
 assert.equal(completeMonthlyInstallments(6,[...rows.slice(0,5),{...rows[5],paid_amount:6000}]),false);
});
