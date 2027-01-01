import test from 'node:test';
import assert from 'node:assert/strict';
import { clientKey, directoryPersonKey, directoryLeadKey, groupLeadsByClient, resolveDirectoryClient, matchesUnlinkedDirectoryRecord } from '../src/webnext/features/clients/lib/groupClients.ts';

const lead=(id,contact,amtPaid,name='Fictional Buyer')=>({id,name,contact,amtPaid,grandTotal:amtPaid*10,date:'2026-12-31'});
test('blank, short, malformed and suffix-colliding contacts cannot combine balances',()=>{
  const rows=[lead('a','',100),lead('b','-',200),lead('c','123',300),lead('d','123',400),
    lead('e','020 123 4567',500),lead('f','+233 20 123 4567',600),
    lead('g','+1 920 123 4567',700),lead('h','+44 920 123 4567',800)];
  const clients=groupLeadsByClient(rows);
  assert.equal(clients.length,7);
  for (const [id,paid] of [['a',100],['b',200],['c',300],['d',400],['e',1100],['g',700],['h',800]]) {
    const result=resolveDirectoryClient(clients,directoryLeadKey(id));
    assert.equal(result.client.totalPaid,paid);
  }
  assert.deepEqual(resolveDirectoryClient(clients,'fictional buyer|').choices.map(c=>c.leadIds),[['a'],['b']]);
  assert.equal(resolveDirectoryClient(clients,'fictional buyer|').client,undefined);
  assert.equal(resolveDirectoryClient(clients,clientKey(rows[4].name,rows[4].contact)).choices.length,3);
  assert.equal(resolveDirectoryClient(clients,directoryLeadKey('gone')).client,undefined);
  assert.equal(resolveDirectoryClient(groupLeadsByClient([rows[0]]),'fictional buyer|').choices.length,1);
});
test('complete phone grouping retains Ghana formats, exact international digits, and rejects weak contacts',()=>{
  const key=directoryPersonKey('  Fictional BUYER','020 123 4567');
  for (const contact of ['+233 20 123 4567','00233-20-123-4567','233201234567','201234567']) assert.equal(directoryPersonKey('Fictional Buyer',contact),key);
  for (const contact of ['','-','123','+23320','0201234567 / 0209876543','abc0201234567','0000000000']) assert.equal(directoryPersonKey('Fictional Buyer',contact),null);
  assert.notEqual(directoryPersonKey('Fictional Buyer','+1 920 123 4567'),key);
  assert.notEqual(directoryPersonKey('Other Buyer','020 123 4567'),key);
  const client=groupLeadsByClient([lead('a','020 123 4567',100)])[0];
  assert.equal(resolveDirectoryClient([client],clientKey(client.name,client.contact)).client,client);
  assert.equal(matchesUnlinkedDirectoryRecord(client,'fictional buyer','+233201234567'),true);
  assert.equal(matchesUnlinkedDirectoryRecord(client,'fictional buyer','+19201234567'),false);
  assert.equal(matchesUnlinkedDirectoryRecord(groupLeadsByClient([lead('b','-',200)])[0],'fictional buyer',''),false);
  // Operational/legacy recognition unchanged.
  assert.equal(clientKey('Fictional Buyer','-'),'fictional buyer|');
});
