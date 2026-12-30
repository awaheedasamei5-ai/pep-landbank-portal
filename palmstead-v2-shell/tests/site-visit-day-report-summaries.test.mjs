import assert from 'node:assert/strict';
import test from 'node:test';
import { readSveDayReportSummaries, SVE_DAY_REPORT_SUMMARY_COLUMNS } from '../src/webnext/features/sve-management/lib/readSveDayReportSummaries.ts';

const makeRows = count => Array.from({length:count},(_,n)=>({
  id:'fictional-'+n,visit_date:new Date(Date.UTC(2026,11,30-n)).toISOString().slice(0,10),
  status:'sent',sent_at:null,report_pdf_path:'fixture/'+n+'.pdf',scheduled_client_count:n===0?3:1,
}));
function fixture(input, cap=137, mutate, abort) {
  const calls=[];
  const client={from(table){
    const call={table,columns:null,options:null,status:null,order:[],range:null,signal:null};
    const query={
      select(columns,options){call.columns=columns;call.options=options;return query;},
      eq(column,value){call.status=[column,value];return query;},
      order(column,options){call.order.push([column,options]);return query;},
      range(from,to){call.range=[from,to];return query;},
      abortSignal(signal){call.signal=signal;return query;},
      then(resolve,reject){
        calls.push(call);
        const data=call.status?input.filter(row=>row.status===call.status[1]):input;
        const page={data:data.slice(call.range[0],Math.min(call.range[0]+cap,call.range[1]+1)),error:null,count:data.length};
        abort?.(calls.length);
        return Promise.resolve(mutate?mutate(page,calls.length):page).then(resolve,reject);
      },
    };
    return query;
  }};
  return {client,calls};
}

test('view-only archive scopes sent records, counts every page and retrieves all 1001 summaries',async()=>{
  const input=[...makeRows(1001),{id:'draft',visit_date:'2026-12-31',status:'draft',report_pdf_path:null,sent_at:null,scheduled_client_count:0}];
  const {client,calls}=fixture(input);
  const rows=await readSveDayReportSummaries(client,false);
  assert.equal(rows.length,1001);assert.equal(rows.at(-1).id,'fictional-1000');
  assert.equal(rows[0].scheduledClientCount,3);
  assert.deepEqual(calls.map(c=>c.range[0]),[0,137,274,411,548,685,822,959]);
  for(const c of calls){
    assert.equal(c.table,'sve_day_report_index');
    assert.equal(c.columns,SVE_DAY_REPORT_SUMMARY_COLUMNS);
    assert.deepEqual(c.options,{count:'exact'});
    assert.deepEqual(c.status,['status','sent']);
    assert.deepEqual(c.order,[['visit_date',{ascending:false}],['id',undefined]]);
  }
  assert.ok(rows.every(r=>r.status==='sent'&&!('entries' in r)));
});

test('management retains exact draft and sent statuses; genuinely empty is allowed',async()=>{
  const input=[{...makeRows(1)[0],id:'draft',visit_date:'2026-12-31',status:'draft',report_pdf_path:null},...makeRows(2)];
  const f=fixture(input);
  const result=await readSveDayReportSummaries(f.client,true);
  assert.deepEqual(result.map(r=>r.status),['draft','sent','sent']);
  assert.equal(f.calls[0].status,null);
  assert.deepEqual(await readSveDayReportSummaries(fixture([]).client,false),[]);
});

test('incomplete, changed count, duplicate date, foreign draft and invalid count never produce partial archive',async()=>{
  const input=makeRows(300);
  for(const corrupt of [
    (p,n)=>n===2?{...p,error:{message:'failure'}}:p,
    (p,n)=>n===2?{...p,count:p.count-1}:p,
    (p,n)=>n===2?{...p,data:[]}:p,
    (p,n)=>n===2?{...p,data:[{...input[0],id:'new-id'},...p.data.slice(1)]}:p,
    (p,n)=>n===2?{...p,data:[{...p.data[0],status:'draft'},...p.data.slice(1)]}:p,
    (p,n)=>n===2?{...p,data:[{...p.data[0],scheduled_client_count:-1},...p.data.slice(1)]}:p,
    (p,n)=>n===2?{...p,count:null}:p,
  ]){
    await assert.rejects(readSveDayReportSummaries(fixture(input,137,corrupt).client,false));
  }
});

test('abort in second page stops further reads and a retry returns the full archive',async()=>{
  const controller=new AbortController(), input=makeRows(1001);
  const aborted=fixture(input,137,null,n=>{if(n===2)controller.abort();});
  await assert.rejects(readSveDayReportSummaries(aborted.client,false,controller.signal),{name:'AbortError'});
  assert.equal(aborted.calls.length,2);
  assert.ok(aborted.calls.every(c=>c.signal===controller.signal));
  const retry=fixture(input,137);
  assert.equal((await readSveDayReportSummaries(retry.client,false)).length,1001);
});
