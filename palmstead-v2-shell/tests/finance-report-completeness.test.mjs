import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { QueryClient } from '@tanstack/react-query';
import { saveFreshReport } from '../src/webnext/shared/lib/saveFreshSalesReport.ts';

const ns = Symbol.for('palmstead.finance-report-completeness');
const binding = `globalThis[Symbol.for(${JSON.stringify(Symbol.keyFor(ns))})]`;
const moduleFor = source => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
const resolution = registerHooks({
  resolve(specifier, context, next) {
    if (/\/use-finance-reports\.ts$/.test(context.parentURL ?? '')) {
      if (specifier === '@tanstack/react-query') return moduleFor('export const useQuery = (options) => options;');
      if (specifier === '@/lib/supabase.client') return moduleFor(`export const requireSupabase = () => ${binding};`);
    }
    if (specifier.startsWith('@/webnext/') || specifier === '@/lib/palmstead/home-reporting-period') {
      return next(new URL('../src/' + specifier.slice(2) + '.ts', import.meta.url).href, context);
    }
    try { return next(specifier, context); } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) return next(specifier + '.ts', context);
      throw error;
    }
  },
});
const { usePaymentsReport, useExpensesReport, useCommissionReport, usePayrollReport } =
  await import('../src/app/(main)/dashboard/finance/_components/use-finance-reports.ts');

const range = { start: '2026-12-01', end: '2026-12-31' };
const all = n => Array.from({ length: n }, (_, i) => String(i).padStart(5, '0'));
const makePayments = n => all(n).map(id => ({ id, agent_key: 'fixture-staff', client_name: 'Fiction only', amount: 2,
  status: 'approved', payment_method: 'Cash', payment_date: '2026-12-05', leads: null }));
const makeExpenses = n => all(n).map(id => ({ id, category: 'Fiction only', logged_by: 'fixture-staff', logged_by_name: 'Staff fixture',
  amount: 3, status: 'approved', expense_date: '2026-12-05', payment_method: 'Cash' }));

function install(t, data, alter = page => page) {
  const seen = [];
  function request(table, opts) {
    let dataRows = [...(data[table] ?? [])];
    const orders = [], filters = [];
    const req = {
      select(columns, params) { assert.match(columns, /\bid\b/); assert.equal(params.count, 'exact'); return req; },
      gte(k, v) { filters.push([k, 'gte', v]); dataRows = dataRows.filter(r => r[k] >= v); return req; },
      lte(k, v) { filters.push([k, 'lte', v]); dataRows = dataRows.filter(r => r[k] <= v); return req; },
      eq(k, v) { filters.push([k, 'eq', v]); dataRows = dataRows.filter(r => r[k] === v); return req; },
      in(k, v) { assert.ok(v.length <= 75); filters.push([k, 'in', v]); dataRows = dataRows.filter(r => v.includes(r[k])); return req; },
      order(k) { orders.push(k); return req; },
      range(from, to) {
        dataRows.sort((a,b) => orders.reduce((n,k) => n || String(a[k]).localeCompare(String(b[k])),0));
        seen.push({ table, from, to, orders, filters, opts });
        req.page = alter({ data: dataRows.slice(from, Math.min(to + 1, from + 250)), count: dataRows.length, error: null }, { table, from });
        return req;
      },
      abortSignal(signal) { assert.equal(signal.aborted,false); return Promise.resolve(req.page); },
    };
    return req;
  }
  globalThis[ns] = { from: request, rpc(name, args, opts) {
    assert.equal(name,'get_commission_breakdown');
    assert.deepEqual(args,{ p_month: '2026-12', p_agent_key: null });
    assert.equal(opts.count,'exact');
    return request(name, opts);
  } };
  t.after(() => { delete globalThis[ns]; });
  return seen;
}

const execute = result => result.queryFn({ signal: new AbortController().signal });

test('payments include row 1001, same-day rows are stable, and staff scope remains', async t => {
  const docs = makePayments(1001);
  docs.push({ ...docs[0], id: 'foreign', agent_key: 'other-fixture', amount: 9999 });
  const seen = install(t, { payments: docs });
  const rows = await execute(usePaymentsReport(range, true, 'fixture-staff'));
  assert.equal(rows.length,1001);
  assert.equal(rows.reduce((total,r)=>total+r.amount,0),2002);
  assert.deepEqual(seen.map(x => x.from),[0,250,500,750,1000]);
  assert.ok(seen.every(x=>x.orders.join(',')==='payment_date,id' &&
    x.filters.some(([k,o,v])=>k==='agent_key'&&o==='eq'&&v==='fixture-staff')));
});

test('expenses include every visible page without broadening recorder scope', async t => {
  const docs = makeExpenses(1001);
  docs.push({ ...docs[0], id: 'foreign', logged_by: 'other-fixture', amount: 9999 });
  const seen = install(t,{expenses:docs});
  const rows = await execute(useExpensesReport(range, true, 'fixture-staff'));
  assert.equal(rows.reduce((total,r)=>total+r.amount,0),3003);
  assert.ok(seen.every(x=>x.orders.join(',')==='expense_date,id'));
});

test('payroll lines are complete before adding earnings and deductions', async t => {
  const runs = all(76).map(id=>({id,period:'2026-12',status:'finalized'}));
  const lines = all(1001).map(id=>({id,payroll_run_id:runs[0].id,payroll_staff_id:'fixture-payee',staff_name:'Fixture Staff',component_type:'earning',amount:4}));
  lines.push({id:'zz',payroll_run_id:runs[0].id,payroll_staff_id:'fixture-payee',staff_name:'Fixture Staff',component_type:'deduction',amount:1});
  const seen=install(t,{payroll_runs:runs,payroll_run_lines:lines});
  const rows=await execute(usePayrollReport(range,true));
  assert.deepEqual(rows,[{period:'2026-12',staffKey:'fixture-payee',staffName:'Fixture Staff',net:4003,status:'finalized'}]);
  assert.equal(seen.filter(s=>s.table==='payroll_run_lines').length,6);
});

test('Commission pages keep the existing month and calculation, skipping zero totals',async t=>{
  const staff=all(501).map(agent_key=>({agent_key,agent_name:'Fixture Staff',personal:3,pool_share:1,
    total: agent_key==='00000'?0:4}));
  const seen=install(t,{get_commission_breakdown:staff});
  const rows=await execute(useCommissionReport(range,true));
  assert.equal(rows.length,500);
  assert.equal(rows[0].agentKey,'00001');
  assert.equal(rows.reduce((s,r)=>s+r.total,0),2000);
  assert.equal(seen.length,3);
  assert.ok(seen.every(s=>s.orders.join(',')==='agent_key'));
});

test('a missing, failed, duplicated, or changing page never becomes a partial total',async t=>{
  const midpage = (page,{from}) => from===0?page:{ ...page, count: page.count - 1 };
  install(t,{payments:makePayments(501)},midpage);
  await assert.rejects(execute(usePaymentsReport(range,true,'fixture-staff')),/completely/);
});

test('a failed page is rejected instead of calculating a smaller total',async t=>{
  install(t,{expenses:makeExpenses(501)},(page,{from})=>from===0?page:{...page,error:new Error('fixture error')});
  await assert.rejects(execute(useExpensesReport(range,true,'fixture-staff')),/complete Finance report/);
});

test('a repeated posted row is rejected instead of inflating totals',async t=>{
  const docs=makePayments(501);
  install(t,{payments:docs},(page,{from})=>from===0?page:{...page,data:[docs[0],...page.data.slice(1)]});
  await assert.rejects(execute(usePaymentsReport(range,true,'fixture-staff')),/verified/);
});

test('a mixed Finance summary cannot save if only one source changes while generating', async t => {
  const qc=new QueryClient();t.after(()=>qc.clear());
  const rows=[['report-payments', [{amount:200}]],['report-expenses', [{amount:20}]]];
  const sources=rows.map(([key, value]) => {
    qc.setQueryData([key],value);
    return { displayed:value,read:()=>qc.getQueryState([key]) };
  });
  let saves=0;
  await assert.rejects(saveFreshReport({sources,build:async()=>{
    await qc.invalidateQueries({queryKey:['report-expenses'],refetchType:'none'});
    return {collected:200,expenses:20};
  },save:()=>{saves++;}}),/changed while/);
  assert.equal(saves,0);
});

test('same-name staff stay separate, and a name containing colons is preserved', async t => {
  const run={id:'fixture-run',period:'2026-12',status:'finalized'};
  const lines=[
    {id:'a',payroll_staff_id:'fixture-a',component_type:'earning',amount:120},
    {id:'b',payroll_staff_id:'fixture-a',component_type:'deduction',amount:20},
    {id:'c',payroll_staff_id:'fixture-b',component_type:'earning',amount:200},
  ].map(line=>({...line,payroll_run_id:run.id,staff_name:'Sam :: Fixture'}));
  install(t,{payroll_runs:[run],payroll_run_lines:lines});
  const rows=await execute(usePayrollReport(range,true));
  assert.deepEqual(rows,[{period:'2026-12',staffKey:'fixture-a',staffName:'Sam :: Fixture',net:100,status:'finalized'},
    {period:'2026-12',staffKey:'fixture-b',staffName:'Sam :: Fixture',net:200,status:'finalized'}]);
});

test('payroll refuses to export a line with no verified payee key', async t => {
  const run={id:'fixture-run',period:'2026-12',status:'finalized'};
  install(t,{payroll_runs:[run],payroll_run_lines:[{id:'a',payroll_run_id:run.id,payroll_staff_id:null,staff_name:'Fixture',component_type:'earning',amount:100}]});
  await assert.rejects(execute(usePayrollReport(range,true)),/verified/);
});


test('actual Payroll, Commission and Summary PDFs preserve two fictional same-name payees',async()=>{
  const {buildPayrollReportPdf,buildCommissionReportRangePdf,buildSummaryReportPdf}=
    await import('../src/app/(main)/dashboard/finance/_components/reports-pdf.ts');
  const a='fixture-key-05050501', b='fixture-key-05050502';
  const payroll=[{period:'2026-12',staffKey:a,staffName:'Sam Example',net:100,status:'signed_off'},
    {period:'2026-12',staffKey:b,staffName:'Sam Example',net:200,status:'paid'}];
  const commission=[{month:'2026-12',agentKey:a,agentName:'Sam Example',personal:10,poolShare:0,total:10},
    {month:'2026-12',agentKey:b,agentName:'Sam Example',personal:20,poolShare:0,total:20}];
  for (const doc of await Promise.all([
    buildPayrollReportPdf(range,payroll,'Fiction only','Fixture',null),
    buildCommissionReportRangePdf(range,commission,'Fiction only','Fixture',null),
    buildSummaryReportPdf(range,[],[],commission,payroll,'Fiction only','Fixture',null),
  ])) {
    const pdf=doc.output();
    assert.ok(pdf.includes('Sam Example [05050501]'));
    assert.ok(pdf.includes('Sam Example [05050502]'));
  }
});
test.after(()=>resolution.deregister());
