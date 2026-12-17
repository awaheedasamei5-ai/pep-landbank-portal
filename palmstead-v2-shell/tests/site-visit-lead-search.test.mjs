import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { findVisitLeadMatches, visitLeadOwners, visitLeadSearchFilter } from '../src/webnext/features/site-visits/lib/visitLeadSearch.ts';

test('visit lead search limits owners and excludes blank, broad and wildcard input', () => {
  assert.deepEqual(visitLeadOwners('staff-a', true, false), ['staff-a']);
  assert.deepEqual(visitLeadOwners('staff-a', false, true), ['company']);
  assert.deepEqual(visitLeadOwners('staff-a', true, true), ['staff-a', 'company']);
  assert.deepEqual(visitLeadOwners('company', true, false), []);
  for (const value of ['', '   ', '05', '%', '__', 'M*', 'Client,other', 'Client)']) assert.equal(visitLeadSearchFilter(value), null);
  assert.deepEqual(visitLeadSearchFilter(' À '), { field: 'name', pattern: 'À%' });
  assert.deepEqual(visitLeadSearchFilter('  O’Connell '), { field: 'name', pattern: '%O’Connell%' });
  assert.deepEqual(visitLeadSearchFilter('+233 54'), { field: 'contact', pattern: '%+233 54%' });
});

test('server matches beyond first page without reading all leads, using existing row scope', async () => {
  const all = Array.from({ length: 1100 }, (_, i) => ({ id: String(i), name: 'A lead '+String(i).padStart(4,'0'), contact: '0200000111', agent_key: 'staff-a', deleted_at: null }));
  const target = { id: 'target', name: 'Zuri Mensah', contact: '0550004182', agent_key: 'staff-a', deleted_at: null };
  all.push(target, { ...target, id: 'other', agent_key: 'staff-b' }, { ...target, id: 'deleted', deleted_at: '2026-12-16' });
  assert.equal(all.slice(0, 1000).some(row => row.id === target.id), false);
  const controller = new AbortController();
  let calls = 0;
  const db = createClient('http://127.0.0.1:21569', 'fictional', { global: { fetch: async (url, init) => {
    calls++;
    const query = new URL(url).searchParams;
    assert.equal(query.get('select'), 'id,name,contact,agent_key');
    assert.equal(query.get('agent_key'), 'in.(staff-a)');
    assert.equal(query.get('deleted_at'), 'is.null');
    assert.equal(query.get('order'), 'name.asc,id.asc');
    assert.equal(query.get('limit'), '31');
    assert.equal(init.signal, controller.signal);
    const field = query.has('contact') ? 'contact' : 'name';
    const term = query.get(field).slice(6).replace(/^%|%$/g, '').toLowerCase();
    const matching = all.filter((row) => row.agent_key === 'staff-a' && !row.deleted_at && row[field].toLowerCase().includes(term));
    return Response.json(matching.slice(0, 31).map(({ deleted_at, ...row }) => row));
  } }, auth: { persistSession: false, autoRefreshToken: false } });
  for (const value of ['Mensah', '0550004182']) {
    const { rows, more } = await findVisitLeadMatches(db, ['staff-a'], visitLeadSearchFilter(value), controller.signal);
    assert.deepEqual(rows.map(row => row.id), ['target']);
    assert.equal(more, false);
  }
  const many = await findVisitLeadMatches(db, ['staff-a'], visitLeadSearchFilter('A lead'), controller.signal);
  assert.equal(many.rows.length, 30);
  assert.equal(many.more, true);
  assert.deepEqual(await findVisitLeadMatches(db, [], visitLeadSearchFilter('Mensah'), controller.signal), { rows: [], more: false });
  assert.equal(calls, 3);
});
