import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadOriginalSveReport } from '../src/webnext/features/sve-management/lib/downloadOriginalSveReport.ts';

const selected = { id: 'selected', visitDate: '2026-12-20', status: 'sent', reportPdfPath: 'saved/original.pdf' };
const archive = { id: selected.id, visit_date: selected.visitDate, report_pdf_path: selected.reportPdfPath };
const bytes = new Blob(['%PDF-1.7\nfictional original'], {type:'application/pdf'});
function fixture() {
  const calls = [];
  const state = { allowed: true, row: archive, actor: true, blob: bytes, error:null };
  const client = {
    rpc: async (...args) => { calls.push(['rpc', ...args]); return { data: state.allowed, error:null }; },
    from: (table) => {
      calls.push(['table', table]);
      const query = {
        select: (...args) => { calls.push(['select', ...args]); return query; },
        eq: (...args) => { calls.push(['eq', ...args]); return query; },
        maybeSingle: async () => ({ data:state.row, error:state.error }),
      };
      return query;
    },
    storage: { from: bucket => ({ download: async path => {
      calls.push(['storage', bucket, path]); return { data:state.blob, error:state.error };
    } }) },
  };
  return { calls, state, client, actor: () => state.actor };
}

test('published download uses only view permission, exact sent ID, and original archive bytes', async () => {
  const f = fixture();
  const result = await downloadOriginalSveReport(f.client, selected, f.actor);
  assert.equal(await result.blob.text(), await bytes.text());
  assert.equal(result.filename,'SVE_Report_2026-12-20.pdf');
  await result.verify();
  const read = [
    ['rpc','has_permission',{p_key:'site_visit_experience.view_reports'}],
    ['table','sve_day_reports'], ['select','id,visit_date,report_pdf_path'],
    ['eq','id','selected'], ['eq','status','sent'],
  ];
  assert.deepEqual(f.calls,[...read,['storage','sve-reports','saved/original.pdf'],...read]);
});

test('missing, stale or inaccessible archives cannot silently substitute a PDF', async () => {
  for (const change of [
    { allowed:false }, { actor:false }, { row:null }, { row:{...archive,id:'same-date-other'} },
    { row:{...archive,visit_date:'2026-12-21'} }, { row:{...archive,report_pdf_path:null} },
    { row:{...archive,report_pdf_path:'other.pdf'} }, { error:new Error('read failed') },
  ]) {
    const f=fixture(); Object.assign(f.state,change);
    await assert.rejects(downloadOriginalSveReport(f.client,selected,f.actor));
    assert.equal(f.calls.some(c=>c[0]==='storage'),false);
  }
  const f=fixture(); f.state.blob=null;
  await assert.rejects(downloadOriginalSveReport(f.client,selected,f.actor), /Could not retrieve/);
});

test('permission, actor, publication status and archive changes during download block final verification', async () => {
  for (const change of [{allowed:false},{actor:false},{row:null},{row:{...archive,report_pdf_path:'new.pdf'}}]) {
    const f=fixture(); const result=await downloadOriginalSveReport(f.client,selected,f.actor);
    Object.assign(f.state,change);
    await assert.rejects(result.verify());
  }
});
