// Local, synthetic transport benchmark only. Never accepts a target URL,
// credentials or database configuration. The fixture itself binds loopback.
import { Agent, createServer, get } from 'node:http';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

export const workloads = Object.freeze([
  'home-summary', 'pipeline-page', 'site-visits-window',
  'leave-availability', 'finance-summary', 'contract-vault-page',
]);

const limits = Object.freeze({ users: 100, iterations: 20, timeoutMs: 5000 });
function integerRange(value, max, label) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`${label} must be an integer from 1 to ${max}`);
  }
  return value;
}

export function parseArgs(args) {
  const options = { users: 10, iterations: 3 };
  const seen = new Set();
  for (const arg of args) {
    const match = /^--(users|iterations)=([1-9][0-9]*)$/.exec(arg);
    if (!match || seen.has(match[1])) throw new Error('Only --users=N and --iterations=N are supported; external targets are forbidden.');
    seen.add(match[1]);
    options[match[1]] = integerRange(Number(match[2]), limits[match[1]], match[1]);
  }
  return options;
}

function expected(owner, kind) {
  // Fictional owner-scoped IDs, dates and counts, never customer/contact values.
  switch (kind) {
    case 'home-summary': return { open: 12, scheduled: 2 };
    case 'leave-availability': return { year: 2027, blocked: ['2027-01-06'] };
    case 'finance-summary': return { approvedPesewas: 230001, pendingPesewas: 5000 };
    default: return { rows: Array.from({ length: 20 }, (_, i) => `fixture-${owner}-${kind}-${i}`), total: 40 };
  }
}

function assertResponse(payload, owner, kind) {
  if (payload?.owner !== owner || payload?.kind !== kind ||
      JSON.stringify(payload.result) !== JSON.stringify(expected(owner, kind))) {
    throw new Error('Synthetic ownership or result integrity mismatch');
  }
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  return +sorted[Math.ceil(p * sorted.length) - 1].toFixed(2);
}

export function summarize(samples, durationMs) {
  const byWorkload = {};
  for (const kind of workloads) {
    const selected = samples.filter(s => s.kind === kind);
    const times = selected.map(s => s.ms);
    byWorkload[kind] = {
      requests: times.length, errors: selected.filter(s => !s.ok).length,
      p50Ms: percentile(times, .50), p95Ms: percentile(times, .95),
      p99Ms: percentile(times, .99),
    };
  }
  const times = samples.map(s => s.ms);
  return { requests: samples.length, errors: samples.filter(s => !s.ok).length,
    p50Ms: percentile(times, .50), p95Ms: percentile(times, .95),
    p99Ms: percentile(times, .99), throughputRps: +((samples.length * 1000) / Math.max(durationMs, 1)).toFixed(2),
    byWorkload };
}

export async function runFixture({ users, iterations, fault = null }) {
  integerRange(users, limits.users, 'users');
  integerRange(iterations, limits.iterations, 'iterations');
  if (fault !== null && fault !== 'scope' && fault !== 'unavailable') throw new Error('Unknown synthetic fault');
  const server = createServer((req, res) => {
    const owner = Number(req.headers['x-fixture-user']);
    const kind = req.url?.slice('/fixture/'.length);
    // Only our generated reads, no mutations, no redirects, no proxy.
    if (req.method !== 'GET' || !req.url?.startsWith('/fixture/') ||
        !workloads.includes(kind) || !Number.isSafeInteger(owner) || owner < 1 || owner > users) {
      res.writeHead(400).end(); return;
    }
    if (fault === 'unavailable' && kind === 'home-summary') { res.writeHead(503).end(); return; }
    const payload = { owner: fault === 'scope' && kind === 'pipeline-page' ? owner + 1 : owner, kind, result: expected(owner, kind) };
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(payload));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const target = server.address();
  if (!target || target.address !== '127.0.0.1') {
    server.close(); throw new Error('Fixture must be bound to loopback');
  }
  // Explicit direct agent avoids inherited proxy settings; no redirect handling.
  const agent = new Agent({ keepAlive: true, maxSockets: users });
  const samples = [];
  const start = performance.now();
  try {
    await Promise.all(Array.from({ length: users }, (_, index) => (async () => {
      const owner = index + 1;
      for (let i = 0; i < iterations; i++) {
        for (const kind of workloads) {
          const before = performance.now();
          let ok = false;
          try {
            const payload = await new Promise((resolve, reject) => {
              const req = get({ host: '127.0.0.1', port: target.port,
                path: `/fixture/${kind}`, agent,
                headers: { 'x-fixture-user': String(owner) },
                signal: AbortSignal.timeout(limits.timeoutMs),
              }, response => {
                if (response.statusCode !== 200) {
                  response.resume(); reject(new Error('Fixture unavailable')); return;
                }
                let body = '';
                response.setEncoding('utf8');
                response.on('data', chunk => { body += chunk; });
                response.on('error', reject);
                response.on('end', () => {
                  try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
                });
              });
              req.on('error', reject);
            });
            assertResponse(payload, owner, kind);
            ok = true;
          } catch { /* Count failed reads, never retry or hide them. */ }
          samples.push({ kind, ms: performance.now() - before, ok });
        }
      }
    })()));
    return { mode: 'synthetic-loopback-only', users, iterations, ...summarize(samples, performance.now() - start) };
  } finally {
    agent.destroy();
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const report = await runFixture(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(report, null, 2));
    if (report.errors) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
