// Loopback-only actual Palmstead reader benchmark. No production URL,
// credentials, data, auth session, writes, or externally configurable target.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const hook = registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.startsWith('file:') && specifier.startsWith('.') && !specifier.endsWith('.ts') &&
    existsSync(new URL(specifier + '.ts', context.parentURL))) return next(specifier + '.ts', context);
  return next(specifier, context);
}});
const { readLeadActivity, LEAD_ACTIVITY_COLUMNS } = await import('../src/webnext/features/pipeline/lib/readLeadActivity.ts');
const { readPaymentsForVisibleLeads } = await import('../src/webnext/features/payments/lib/readPaymentEvidence.ts');
const { matchesApprovedLedger } = await import('../src/webnext/shared/lib/scopedEngagementRead.ts');
hook.deregister();

const CAP = 137;
const stages = new Map([[1, 20], [10, 100], [50, 250], [100, 1000]]);
const PAYMENT_COLUMNS = 'id,lead_id,agent_key,amount,payment_date,client_name,payment_method,note,status,decided_by,decided_by_name,decided_at,paid_after_approval,balance_after_approval,contract_total_at_approval,approval_snapshot_is_legacy,receipt_number,void_reason,receipt_proof_path,reference_number,correction_reason';
const pct = (values, p) => values[Math.max(0, Math.ceil(values.length * p) - 1)] ?? 0;
export function parseArgs(args) {
  if (!args.length) return 1;
  if (args.length === 1 && args[0] === '--paced') return 100;
  if (args.length !== 1 || !/^--users=(1|10|50|100)$/.test(args[0])) throw Error('Only --users=1, 10, 50, or 100, or fixed --paced. No external target or other options.');
  return Number(args[0].slice(8));
}
const padded = (n) => String(n).padStart(6, '0');
const leadId = (job) => 'fixture-lead-' + padded(job);
const identity = (job) => 'fixture-actor-' + padded(job);
export function fixtureCounts(job) {
  const large = job % 10 === 0;
  return { activity: large ? 1001 : 37, payments: large ? 1001 : 6 };
}

function rowFor(table, job, index, count) {
  const lead = leadId(job), actor = identity(job);
  if (table === 'activity_log') return {
    id: lead + '-activity-' + padded(index), lead_id: lead, agent_key: actor, agent_name: 'Fictional staff',
    client: 'Fictional buyer', action: 'Fixture activity ' + index, detail: 'Fixture detail', note: null, method: 'Phone',
    follow: null, outcome: 'Reached', call_started_at: null, call_ended_at: null, created_at: '2026-12-01T00:00:00Z',
  };
  return { id: lead + '-payment-' + padded(index), lead_id: lead, agent_key: actor, amount: index === count - 1 ? 9999 : 1.01,
    payment_date: '2026-12-01', client_name: 'Fictional buyer', payment_method: 'Cash',
    status: index === count - 1 ? 'pending' : 'approved', note: null, receipt_number: null };
}

export async function benchmark(users, { journeyLimit, fault = null, paced = false } = {}) {
  if (!stages.has(users) || (paced && users !== 100)) throw Error('Unsupported virtual-user count.');
  const journeys = journeyLimit ?? stages.get(users);
  if (!Number.isInteger(journeys) || journeys < 1 || journeys > stages.get(users)) throw Error('Journey count exceeds fixed stage limit.');
  assert.ok(fault === null || fault === "incomplete" || fault === "foreign");
  const counts = { requests: 0, bytes: 0, contractViolations: 0, activity: 0, payments: 0, faultResponses: 0, peakAwaitingHeaders: 0, peakActiveJourneys: 0 };
  let outbound = 0, activeJourneys = 0;
  const server = createServer((req, res) => {
    try {
      counts.requests++;
      assert.equal(req.method, 'GET');
      const url = new URL(req.url, 'http://127.0.0.1');
      const job = Number(req.headers['x-fixture-job']);
      assert.ok(Number.isInteger(job) && job >= 1 && job <= journeys);
      const table = url.pathname.split('/').at(-1);
      assert.ok(['activity_log', 'payments'].includes(table));
      const isActivity = table === 'activity_log';
      assert.equal(url.pathname, '/rest/v1/' + table);
      assert.equal(url.searchParams.get('select'), isActivity ? LEAD_ACTIVITY_COLUMNS : PAYMENT_COLUMNS);
      assert.equal(url.searchParams.get('lead_id'), isActivity ? 'eq.' + leadId(job) : 'in.(' + leadId(job) + ')');
      assert.equal(url.searchParams.get('order'), isActivity ? 'created_at.desc,id.asc' : 'id.asc');
      assert.match(req.headers.prefer ?? '', /count=exact/);
      assert.equal(Number(url.searchParams.get('limit')), 250);
      const offset = Number(url.searchParams.get('offset'));
      assert.ok(Number.isInteger(offset) && offset >= 0);
      const shape = fixtureCounts(job);
      const total = isActivity ? shape.activity : shape.payments;
      assert.ok(offset < total);
      const section = Array.from({ length: Math.min(CAP, total - offset) }, (_, i) => rowFor(table, job, offset + i, total));
      if (fault === "incomplete" && job === 1 && !isActivity) {
        counts.faultResponses++;
        res.writeHead(200, { 'content-type': 'application/json', 'content-range': '*/' + total });
        return res.end('[]');
      }
      if (fault === "foreign" && job === 1 && !isActivity) { counts.faultResponses++; section[0].lead_id = "fixture-foreign-lead"; }
      const data = JSON.stringify(section);
      counts[isActivity ? 'activity' : 'payments']++;
      counts.bytes += Buffer.byteLength(data);
      res.writeHead(200, { 'content-type':'application/json', 'content-range': offset + '-' + (offset + section.length - 1) + '/' + total });
      res.end(data);
    } catch {
      counts.contractViolations++;
      res.writeHead(400, { 'content-type': 'application/json' }); res.end('{"message":"Fixture scope or query contract violated"}');
    }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const address = server.address();
  assert.equal(address.address, '127.0.0.1');
  const endpoint = 'http://127.0.0.1:' + address.port;
  const delay = monitorEventLoopDelay({ resolution: 20 }); delay.enable();
  const start = performance.now(); let nextJob = 1, complete = 0, failed = 0, started = 0, generatorLate = 0, capacityDrops = 0; const startLags = []; const durations = [], typical = [], large = [], failures = [];
  async function one(job) {
      const begin = performance.now(), shape = fixtureCounts(job);
      started++;
      activeJourneys++; counts.peakActiveJourneys = Math.max(counts.peakActiveJourneys, activeJourneys);
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const db = createClient(endpoint, 'fictional-only', {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          global: { headers: { 'x-fixture-job': String(job) }, fetch: async (url, init) => {
            assert.equal(new URL(url).origin, endpoint);
            assert.equal(init?.method, 'GET');
            outbound++; counts.peakAwaitingHeaders = Math.max(counts.peakAwaitingHeaders, outbound);
            try { return await fetch(url, { ...init, redirect: 'error' }); } finally { outbound--; }
          }},
        });
        const lead = leadId(job);
        const reads = await Promise.allSettled([
          readLeadActivity(db, lead, controller.signal),
          readPaymentsForVisibleLeads(db, [lead], controller.signal),
        ]);
        if (reads.some(r => r.status === 'rejected')) throw new Error('Complete reader rejected');
        const [activity, payments] = reads.map(r => r.value);
        assert.equal(activity.length, shape.activity); assert.equal(payments.length, shape.payments);
        assert.ok(activity.every((r, i) => r.id === lead + '-activity-' + padded(i) && r.leadId === lead && r.agentKey === identity(job)));
        assert.ok(payments.every((r, i) => r.id === lead + '-payment-' + padded(i) && r.leadId === lead && r.agentKey === identity(job)));
        const approved = payments.filter(p => p.status === 'approved');
        assert.equal(approved.length, shape.payments - 1);
        const expected = (shape.payments - 1) * 101;
        assert.equal(approved.reduce((t, r) => t + Math.round(r.amount * 100), 0), expected);
        assert.equal(matchesApprovedLedger([{id:lead,amtPaid:expected/100}], approved), true);
        complete++;
      } catch (err) {
        failed++; if (failures.length < 5) failures.push({job, error: String(err?.message ?? err)});
      } finally {
        clearTimeout(timeout); activeJourneys--;
        const elapsed = performance.now() - begin; durations.push(elapsed);
        (shape.activity > CAP ? large : typical).push(elapsed);
      }
  }
  async function worker() {
    while (nextJob <= journeys) await one(nextJob++);
  }
  try {
    if (paced) {
      // Fixed 100 starts/s for 10s, max 100 active. Do not queue or
      // replay missed arrivals into bursts; account for every drop.
      const pending = new Set();
      for (let job = 1; job <= journeys; job++) {
        const target = start + (job - 1) * 10;
        const wait = target - performance.now();
        if (wait > 0) await new Promise(ok => setTimeout(ok, wait));
        const lag = Math.max(0, performance.now() - target);
        if (lag >= 10) { generatorLate++; continue; }
        if (activeJourneys >= users) { capacityDrops++; continue; }
        startLags.push(lag);
        const promise = one(job).finally(() => pending.delete(promise));
        pending.add(promise);
      }
      await Promise.all(pending);
    } else {
      await Promise.all(Array.from({length: Math.min(users, journeys)}, () => worker()));
    }
    const wallMs = performance.now() - start;
    for (const bucket of [durations, typical, large]) bucket.sort((a,b)=>a-b);
    delay.disable();
    const num = n => Number(n.toFixed(2));
    return { mode:'actual-palmstead-readers-loopback-fictional', paced, users, journeys, started, complete, failed, generatorLate, capacityDrops, failures, ...counts,
      startLagP95Ms:num(pct(startLags.sort((a,b)=>a-b),.95)),
      wallMs:num(wallMs), journeysPerSec:num(complete*1000/wallMs),
      p50Ms:num(pct(durations,.50)), p95Ms:num(pct(durations,.95)), p99Ms:num(pct(durations,.99)), maxMs:num(durations.at(-1)??0),
      typical:{journeys:typical.length,p95Ms:num(pct(typical,.95))},
      large:{journeys:large.length,p95Ms:num(pct(large,.95))},
      eventLoopP95Ms:num(delay.percentile(95)/1e6),
      scope:'Real SDK and reader code, synthetic in-memory HTTP records (10% large histories, 137 row cap); not UI, PostgreSQL, RLS, network latency, hosted capacity, or production traffic.' };
  } finally {
    delay.disable(); server.closeAllConnections(); await new Promise(ok=>server.close(ok));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const result = await benchmark(parseArgs(args), { paced: args[0] === '--paced' });
  console.log(JSON.stringify(result,null,2));
  if (result.failed || result.contractViolations || result.complete !== result.journeys) process.exitCode=1;
}
