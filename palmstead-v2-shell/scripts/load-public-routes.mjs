// Actual local Next route workload. No configurable URL, external credential,
// user data, or network calls to a real API. Default is a small smoke run.
import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { Agent, createServer, get } from 'node:http';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const childFlag = '--fixture-next-child';
const fixtures = {
  ROYAL_PALM_SAMPLE_ESTATE_RECORD: JSON.stringify({ lessor:'Fixture Royal Family', representative:'Fixture Royal Delegate', title:'FIXTURE-RP-TITLE', deed:'FIXTURE-RP-DEED' }),
  NOVA_ROYAL_CONTRACT_RECORD: JSON.stringify({ lessor:'Fixture Nova Family', representative:'Fixture Nova Delegate', title:'FIXTURE-NR-TITLE', deed:'FIXTURE-NR-DEED', lodgment:'FIXTURE-NR-LODGE' }),
};
export function argsFor(args) {
  if (args.length > 1 || (args.length && !/^--users=(1|5|10)$/.test(args[0]))) {
    throw Error('Only --users=1, --users=5, or --users=10 are supported; no external targets.');
  }
  return Number(args[0]?.split('=')[1] ?? 1);
}
function assertNoDotEnv() {
  for (const base of [root, resolve(root,'..')]) {
    if (readdirSync(base).some(name => /^\.env($|\.)/.test(name))) {
      throw Error('Refusing checkout with .env files; use a clean synthetic checkout.');
    }
  }
}
const routes = [
  { name:'health', path:'/api/health' },
  { name:'royal-palm', path:'/contract-sample/royal-palm', filename:'Royal-Palm-Enclave-Sample-Contract-DRAFT.pdf', survey:'X4114', ref:'FIXTURE-RP-TITLE' },
  { name:'nova-royal', path:'/contract-sample/nova-royal', filename:'Nova-Royale-Enclave-Sample-Contract-DRAFT.pdf', survey:'Y1902', ref:'FIXTURE-NR-TITLE' },
  { name:'unknown', path:'/contract-sample/not-an-estate' },
];
export function validate(route, response, checked) {
  const { status, headers, bytes } = response;
  if (route.name === 'health') {
    assert.equal(status,200);
    assert.equal(bytes.toString(),'{"status":"ok"}');
    assert.match(headers['cache-control'], /no-store/);
    return;
  }
  if (route.name === 'unknown') { assert.equal(status,404); return; }
  assert.equal(status,200);
  assert.equal(headers['content-type'],'application/pdf');
  assert.equal(headers['content-disposition'],`attachment; filename="${route.filename}"`);
  assert.equal(headers['x-content-type-options'],'nosniff');
  assert.equal(headers['x-robots-tag'],'noindex');
  assert.match(headers['cache-control'],/public/);
  assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const key = route.name + ':' + hash;
  if (!checked.has(key)) {
    const result = spawnSync('pdftotext',['-raw','-','-'],{input:bytes,encoding:'utf8',maxBuffer:2*1024*1024,timeout:10000});
    assert.equal(result.status,0,result.stderr);
    const pages = result.stdout.split('\f').filter(page=>page.trim());
    assert.equal(pages.length,10);
    assert.ok(pages.every(page => /DRAFT/i.test(page)), 'all ten pages must be DRAFT');
    assert.ok(result.stdout.includes(route.survey), 'survey reference absent');
    assert.ok(result.stdout.includes(route.ref), 'synthetic estate reference absent');
    checked.add(key);
  }
  return hash;
}
if (process.argv[2] === childFlag) {
  // Direct invocation is denied; only the parent with isolated environment
  // and IPC can start this local server.
  if (!process.send || process.env.PALMSTEAD_LOCAL_LOAD !== '1') throw Error('Run the parent harness.');
  assertNoDotEnv();
  const next = (await import('next')).default;
  const server = createServer();
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  const address = server.address();
  assert.equal(address.address,'127.0.0.1');
  const app=next({dev:true,dir:root,hostname:'127.0.0.1',port:address.port,turbopack:true});
  await app.prepare();
  const handle=app.getRequestHandler();
  server.on('request',(req,res)=>handle(req,res));
  process.send({port:address.port});
  process.on('disconnect',()=>process.exit(0));
} else if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const users=argsFor(process.argv.slice(2));
  assertNoDotEnv();
  assert.ok(existsSync(resolve(root,'node_modules/next/package.json')), 'Install the pinned project dependencies first.');
  assert.equal(spawnSync('pdftotext',['-v']).status,0,'pdftotext required');
  const child=fork(fileURLToPath(import.meta.url),[childFlag],{
    cwd:root, execArgv:[], stdio:['ignore','inherit','inherit','ipc'],
    env:{ PATH:process.env.PATH, NODE_ENV:'development', NEXT_TELEMETRY_DISABLED:'1',
      PALMSTEAD_LOCAL_LOAD:'1', NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:1',
      NEXT_PUBLIC_SUPABASE_ANON_KEY:'fictional-only', ...fixtures },
  });
  const agent=new Agent({keepAlive:true,maxSockets:users});
  const checked=new Set();
  const group=[];
  try {
    const port=await new Promise((ok,fail)=>{
      const timer=setTimeout(()=>fail(Error('Local Next startup timeout')),180000);
      child.once('error',fail);
      child.once('exit',code=>{clearTimeout(timer);fail(Error('Local Next stopped: '+code));});
      child.once('message',m=>{clearTimeout(timer);assert.ok(Number.isInteger(m.port)&&m.port>0&&m.port<65536);ok(m.port);});
    });
    async function one(route) {
      const start=performance.now();
      const result=await new Promise((ok,fail)=>{
        const req=get({host:'127.0.0.1',port,path:route.path,agent,signal:AbortSignal.timeout(180000)},res=>{
          const chunks=[];let total=0;
          res.on('data',c=>{total+=c.length;if(total>4*1024*1024){req.destroy(Error('Response over limit'));return;}chunks.push(c);});
          res.on('error',fail);res.on('end',()=>ok({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks)}));
        }); req.on('error',fail);
      });
      const ms=performance.now()-start;
      return { name:route.name, ms:+ms.toFixed(2), hash:validate(route,result,checked), bytes:result.bytes.length };
    }
    // Cold first call and validation per route; don't mix compilation with warm metrics.
    const cold=[];
    for (const route of routes) cold.push(await one(route));
    // Same-estate groups model public burst concurrency; then mixed estates.
    for (const route of routes.filter(r=>r.name!=='unknown')) {
      const items=await Promise.all(Array.from({length:users},()=>one(route)));
      const times=items.map(i=>i.ms).sort((a,b)=>a-b);
      group.push({workload:route.name,users,requests:items.length,p50Ms:times[Math.ceil(times.length*.50)-1],p95Ms:times[Math.ceil(times.length*.95)-1],maxMs:times.at(-1),distinctPdfHashes:new Set(items.map(i=>i.hash).filter(Boolean)).size});
    }
    const mixed=await Promise.all(Array.from({length:users},(_,i)=>one(routes[1+i%2])));
    console.log(JSON.stringify({mode:'actual-next-dev-loopback',users,cold,groups:group,mixed,validation:'All PDF hashes checked against 10 DRAFT pages, expected survey and synthetic record; no external effects.',limitations:'Development HTTP timing, not production or authenticated app capacity; hashes alone do not count renderer invocations.'},null,2));
  } finally { agent.destroy(); if(child.connected) child.disconnect(); child.kill(); }
}
