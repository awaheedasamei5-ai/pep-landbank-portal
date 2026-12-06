import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { MutationObserver, QueryClient, QueryObserver } from '@tanstack/react-query';

// Run the actual Finance approval and dashboard Realtime hooks. Only
// React bindings, the hosted transport and fictional records are replaced.
const namespace = Symbol.for('palmstead.approved-payment-view-sync');
const b = `globalThis[Symbol.for(${JSON.stringify(Symbol.keyFor(namespace))})]`;
const asModule = (src) => ({ url: `data:text/javascript,${encodeURIComponent(src)}`, shortCircuit: true });
const resolution = registerHooks({
  resolve(specifier, context, next) {
    if (/\/(use-finance-payments|useDashboardRealtime)\.ts$/.test(context.parentURL ?? '')) {
      if (specifier === '@tanstack/react-query') return asModule(`
        export const useQueryClient = () => ${b}.cache;
        export const useMutation = (options) => ${b}.mutate(options);
        export const useQuery = () => { throw Error('unexpected query hook'); };
        export const useInfiniteQuery = useQuery;
      `);
      if (specifier === 'react') return asModule(`export const useEffect = (effect) => ${b}.cleanups.push(effect());`);
      if (specifier === '@/lib/supabase.client') return asModule(`export const requireSupabase = () => ${b}.client;`);
      if (specifier === '../../../data/client') return asModule(`export const getSupabaseClient = () => ${b}.client;`);
      if (specifier === '../../../auth/useSessionStore') return asModule(`export const useSessionStore = (select) => select(${b}.session);`);
    }
    if (specifier === '@/webnext/features/payments/lib/invalidatePaymentViews') {
      return next(new URL('../src/webnext/features/payments/lib/invalidatePaymentViews.ts', import.meta.url).href, context);
    }
    try { return next(specifier, context); } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) {
        return next(specifier + '.ts', context);
      }
      throw error;
    }
  },
});
const { useApprovePayment, useDeclinePayment, useFlagPaymentCorrection, useResubmitPayment, useLogPayment, PaymentApprovalUnconfirmed } = await import('../src/app/(main)/dashboard/finance/_components/use-finance-payments.ts');
const { useDashboardRealtime } = await import('../src/webnext/features/dashboard/hooks/useDashboardRealtime.ts');

const keys = {
  queue: ['finance-payments', 'pending-approval', 'fixture-manager', true],
  finance: ['finance-overview', true, 'fixture-manager'],
  financeReport: ['report-payments', { start: '2026-01-01', end: '2026-01-31' }, 'company'],
  master: ['leadsAll', 'fixture-manager', 'manager', 'projected-pipeline-register', 'master'],
  company: ['companyLeads', 'fixture-manager', 'manager', 'projected-pipeline-register', 'company'],
  own: ['leads', 'fixture-agent', 'agent', 'projected-pipeline-register', 'staff'],
  detail: ['lead', 'fixture-manager', 'manager', 'company', 'fictional'],
  payments: ['payments', 'scoped-v2', 'company', 'fixture-manager', 'manager', ['fictional']],
  sales: ['salesReportData', 'master', 'fixture-manager', 'manager'],
  unrelated: ['profiles'],
  inactive: ['salesReportData', 'mine', 'another-fixture', 'agent'],
};

function environment(t, { fail = false, role = 'manager', unpostedRpc } = {}) {
  const cache = new QueryClient({ defaultOptions: { queries: { staleTime: 60000, retry: false } } });
  const cancel = [], cleanups = [], subscriptions = [], needed = [], mutations = [];
  let afterPaid = 0, subscribed, onReportDone;
  const reportGate = new Promise((resolve) => { onReportDone = resolve; });
  const view = scope => scope === 'own' ? [] : scope === 'unrelated' ? 'unrelated' :
    scope === 'queue' ? (afterPaid ? [] : ['fictional-payment']) : afterPaid;
  for (const [scope, queryKey] of Object.entries(keys)) {
    cache.setQueryData(queryKey, view(scope));
    if (scope === 'inactive') continue;
    const observer = new QueryObserver(cache, {
      queryKey, queryFn: async () => {
        needed.push(scope);
        if (scope === 'sales') await reportGate;
        return view(scope);
      },
    });
    cancel.push(observer.subscribe(() => {}));
  }
  const channel = {
    on(event, filter, callback) { assert.equal(event, 'postgres_changes'); subscriptions.push({ filter, callback }); return this; },
    subscribe(callback) { subscribed = callback; return this; },
  };
  const client = {
    channel: () => channel,
    removeChannel: (value) => assert.equal(value, channel),
    rpc: async (name, body) => {
      if (unpostedRpc) {
        assert.equal(name, unpostedRpc);
        assert.equal(body.p_payment_id, 'fictional-payment');
        mutations.push(name);
        if (fail) return { error: new Error('not posted in fixture') };
        return { error: null };
      }
      assert.equal(name, 'approve_payment');
      assert.deepEqual(body, { p_payment_id: 'fictional-payment' });
      mutations.push(name);
      if (fail) return { error: new Error('not posted in fixture'), data: null };
      afterPaid = 700;
      return { error: null, data: { new_amt_paid: 700, new_balance: 900, contract_total: 1600 } };
    },
    from(table) {
      assert.equal(table, 'payments');
      return {
        select() { return this; },
        eq(column, value) { assert.equal(column, 'id'); assert.equal(value, 'fictional-payment'); return this; },
        async maybeSingle() {
          return { data: { paid_after_approval: 700, balance_after_approval: 900, contract_total_at_approval: 1600, approval_snapshot_is_legacy: false } };
        },
      };
    },
  };
  globalThis[namespace] = { cache, client, cleanups, mutate: (options) => new MutationObserver(cache, options),
    session: { profile: { key: role === 'manager' ? 'fixture-manager' : 'fixture-agent', role }, demoMode: false } };
  t.after(() => { onReportDone(); cleanups.forEach(fn => fn?.()); cancel.forEach(fn => fn()); cache.clear(); delete globalThis[namespace]; });
  return { cache, subscriptions, needed, mutations, onReportDone, notify: (status) => subscribed(status), setAfter: () => { afterPaid = 700; } };
}

async function assertFresh(env) {
  env.onReportDone();
  await new Promise(resolve => setImmediate(resolve));
  for (const scope of ['finance', 'financeReport', 'master', 'company', 'detail', 'payments', 'sales']) {
    assert.equal(env.cache.getQueryData(keys[scope]), 700, `${scope} reflects the same posted amount`);
  }
  assert.deepEqual(env.cache.getQueryData(keys.queue), []);
  assert.deepEqual(env.cache.getQueryData(keys.own), [], 'the other staff register cannot receive the Company record from the cache');
  assert.equal(env.cache.getQueryData(keys.unrelated), 'unrelated');
  assert.ok(!env.needed.includes('unrelated') && !env.needed.includes('inactive'));
  assert.equal(env.cache.getQueryState(keys.inactive).isInvalidated, true);
}

test('confirmed Finance approval refreshes scoped views without realtime or waiting for Sales', async t => {
  const e = environment(t);
  const receipt = await useApprovePayment().mutate('fictional-payment');
  assert.deepEqual(receipt, { paidAfterApproval: 700, balanceAfterApproval: 900, contractTotalAtApproval: 1600, approvalSnapshotIsLegacy: false });
  assert.deepEqual(e.mutations, ['approve_payment']);
  assert.equal(e.cache.getQueryData(keys.sales), 0, 'slow report read has not blocked the confirmed approval');
  await assertFresh(e);
});

test('failed approval does not invalidate or update any view', async t => {
  const e = environment(t, { fail: true });
  await assert.rejects(useApprovePayment().mutate('fictional-payment'), /not posted/);
  assert.deepEqual(e.needed, []);
  assert.equal(e.cache.getQueryData(keys.master), 0);
});

test('an event in a second Management session rereads scoped evidence and reports', async t => {
  const e = environment(t);
  useDashboardRealtime();
  e.notify('SUBSCRIBED');
  assert.deepEqual(e.needed, [], 'no duplicate cold-load refresh');
  e.setAfter();
  const payment = e.subscriptions.find(x => x.filter.table === 'payments');
  assert.equal(payment.filter.event, '*', 'still refreshes on void and reversal');
  payment.callback();
  await assertFresh(e);
});

test('reconnect catches a missed event; existing staff subscription scope is unchanged', async t => {
  const e = environment(t, { role: 'staff' });
  useDashboardRealtime();
  const payment = e.subscriptions.find(x => x.filter.table === 'payments');
  assert.equal(payment.filter.filter, 'agent_key=eq.fixture-agent');
  assert.equal(e.subscriptions.find(x => x.filter.table === 'leads').filter.filter, 'agent_key=eq.fixture-agent');
  e.notify('SUBSCRIBED');
  e.notify('CHANNEL_ERROR');
  e.setAfter();
  e.notify('SUBSCRIBED');
  await assertFresh(e);
});

test.after(() => resolution.deregister());

for (const [rpc, make, input] of [
  ['decline_payment', useDeclinePayment, {reason: 'Fixture'}],
  ['flag_payment_needs_correction', useFlagPaymentCorrection, {reason: 'Fixture'}],
  ['resubmit_payment', useResubmitPayment, {amount: 100, paymentMethod: 'cash', note: 'Fixture'}],
]) test(rpc + ' refreshes Finance status without touching Sales or Pipeline', async t => {
  const env = environment(t, {unpostedRpc: rpc});
  await make().mutate({...input,paymentId:'fictional-payment'});
  assert.deepEqual(env.needed.sort(), ['finance','financeReport','queue']);
});
test('a failed payment status change never clears or refreshes Finance views', async t => {
  const env = environment(t, {unpostedRpc:'decline_payment',fail:true});
  await assert.rejects(useDeclinePayment().mutate({paymentId:'fictional-payment',reason:'Fixture'}),/not posted in fixture/);
  assert.deepEqual(env.needed,[]);
});

test('a new staff payment refreshes the unposted report and count without touching Sales or Pipeline', async t => {
  const env = environment(t, {role:'agent'});
  const sb = globalThis[namespace].client;
  sb.auth = {getUser: async () => ({data:{user:{id:'fixture-account'}}})};
  sb.from = table => {
    assert.equal(table,'payments');
    return {
      insert(row) {assert.equal(row.status,'pending'); assert.equal(row.agent_key,'fixture-agent'); return this;},
      select(column) {assert.equal(column,'id'); return this;},
      async single() {return {data:{id:'fictional-payment'},error:null};}
    };
  };
  const saved = await useLogPayment('agent').mutate({lead:{id:'fixture-lead',name:'Fixture',agentKey:'fixture-agent'},amount:100,
    paymentMethod:'cash',paymentDate:'2026-12-06',note:'',referenceNumber:''});
  assert.equal(saved.status,'pending');
  assert.deepEqual(env.needed.sort(),['finance','financeReport','queue']);
});

for (const failure of ['server rejection', 'transport interruption']) test('a saved entry with unconfirmed approval never looks retryable: ' + failure, async t => {
  const env = environment(t);
  const sb = globalThis[namespace].client;
  const commands = [];
  sb.from = table => {
    assert.equal(table,'payments');
    return {
      insert(row) {commands.push(['insert', row.status]); return this;},
      select(column) {assert.equal(column,'id'); return this;},
      async single() {return {data:{id:'fictional-saved-payment'},error:null};}
    };
  };
  sb.rpc = async (name, params) => {
    commands.push([name,params.p_payment_id]);
    if (failure === 'transport interruption') throw new Error('Synthetic connection loss');
    return {error:new Error('Synthetic approval refused')};
  };
  await assert.rejects(useLogPayment('manager').mutate({lead:{id:'fixture-lead',name:'Fixture',agentKey:'fixture-agent'},amount:100,
    paymentMethod:'cash',paymentDate:'2026-12-06',note:'',referenceNumber:''}), error =>
    error instanceof PaymentApprovalUnconfirmed && error.paymentId==='fictional-saved-payment');
  assert.deepEqual(commands,[['insert','pending'],['approve_payment','fictional-saved-payment']]);
  assert.ok(env.needed.includes('queue'));
  assert.ok(env.needed.includes('finance'));
  assert.ok(env.needed.includes('financeReport'));
});
