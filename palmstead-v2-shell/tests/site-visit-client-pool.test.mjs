import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visitClientPool, belongsToPersonalVisitPool, matchesPersonalVisitCharge } from '../src/webnext/features/site-visits/lib/visitClientPool.ts';

test('one staff recorder does not make Company Leads or uncertain history their clients', () => {
  const rows = [
    {id:'p',agentKey:'staff',leadId:'lead-a',clientPool:'personal'},
    {id:'c',agentKey:'staff',leadId:'lead-c',clientPool:'company'},
    {id:'explicit-company-no-link',agentKey:'staff',leadId:null,clientPool:'company'},
    {id:'unknown-link',agentKey:'staff',leadId:'missing'},
    {id:'legacy-walk-in',agentKey:'staff',leadId:null},
    {id:'other-personal',agentKey:'other',leadId:'lead-b',clientPool:'personal'},
  ];
  assert.deepEqual(rows.filter(r => belongsToPersonalVisitPool(r, 'staff')).map(r => r.id), ['p']);
  assert.equal(visitClientPool('company', null), 'company');
  assert.equal(visitClientPool(null, 'missing'), 'unknown');
  assert.equal(visitClientPool(null, null), 'unlinked');
  assert.equal(visitClientPool('bogus', 'missing'), 'unknown');
});

test('the booker does not determine whose costs appear in staff totals', () => {
  const charges = [
    {agent_key:'staff',charge_pool:'personal',charge_agent_key:'staff',amount:25},
    {agent_key:'staff',charge_pool:'company',charge_agent_key:null,amount:25},
    {agent_key:'staff',charge_pool:'unlinked',charge_agent_key:null,amount:25},
    {agent_key:'staff',charge_pool:'unknown',charge_agent_key:null,amount:25},
    {agent_key:'staff',charge_pool:'personal',charge_agent_key:'other',amount:25},
    {agent_key:'staff',amount:25},
  ];
  assert.equal(charges.filter(c=>matchesPersonalVisitCharge(c,'staff')).reduce((x,c)=>x+c.amount,0),25);
});
