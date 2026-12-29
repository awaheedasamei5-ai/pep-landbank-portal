import { test } from 'node:test';
import assert from 'node:assert/strict';
import { argsFor, validate } from '../scripts/load-public-routes.mjs';
test('actual public route harness rejects arbitrary target and excessive concurrency',()=>{
  for (const args of [['--target=https://palmstead-v2-shell.vercel.app'],['--users=100'],['--users=0'],['--users=1','--users=1'],['--fixture-next-child']]) assert.throws(()=>argsFor(args));
  assert.equal(argsFor([]),1);
  assert.equal(argsFor(['--users=5']),5);
  assert.equal(argsFor(['--users=10']),10);
});
test('health cannot expose extra data or use stale cache',()=>{
  const route={name:'health'};
  const good={status:200,headers:{'cache-control':'no-store'},bytes:Buffer.from('{"status":"ok"}')};
  assert.doesNotThrow(()=>validate(route,good,new Set()));
  assert.throws(()=>validate(route,{...good,bytes:Buffer.from('{"status":"ok","debug":"unexpected"}')},new Set()));
  assert.throws(()=>validate(route,{...good,headers:{'cache-control':'public'}},new Set()));
});
test('unknown estate must remain unavailable and invalid PDF refused',()=>{
  assert.throws(()=>validate({name:'unknown'},{status:200},new Set()));
  assert.throws(()=>validate({name:'royal-palm',filename:'example.pdf',survey:'X4114',ref:'FIXTURE'},{status:200,headers:{'content-type':'application/pdf','content-disposition':'attachment; filename="example.pdf"','x-content-type-options':'nosniff','x-robots-tag':'noindex','cache-control':'public'},bytes:Buffer.from('bad')},new Set()));
});
