import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { GET, HEAD, dynamic, runtime } from '../src/app/api/health/route.ts';

test('liveness is no-store, small, and has no account or dependency data', async () => {
  assert.equal(dynamic, 'force-dynamic');
  assert.equal(runtime, 'nodejs');
  const response = GET();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.deepEqual(await response.json(), { status: 'ok' });
  const head = HEAD();
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('two isolated runtime workers expose identical liveness without shared state', async () => {
  const url = new URL('../src/app/api/health/route.ts', import.meta.url).href;
  const source = `
    import { parentPort } from 'node:worker_threads';
    import { GET } from ${JSON.stringify(url)};
    const res=GET();
    parentPort.postMessage({status:res.status,body:await res.text(),cache:res.headers.get('cache-control')});
  `;
  const worker = () => new Promise((resolve,reject) => {
    const w=new Worker(source,{eval:true,execArgv:['--experimental-transform-types'],env:{}});
    w.once('message',resolve);w.once('error',reject);w.once('exit',code=>{if(code!==0)reject(new Error('worker exited '+code));});
  });
  const [one,two]=await Promise.all([worker(),worker()]);
  assert.deepEqual(one,two);
  assert.deepEqual(one,{status:200,body:'{"status":"ok"}',cache:'no-store, max-age=0'});
});
