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
const { useApprovePayment, useDeclinePayment, useFlagPaymentCorrection, useResubmitPayment, useVoidClientPayment, useEditClientPayment, useLogPayment, findSavedPaymentAttempt, PaymentProofAttachmentError, UnconfirmedPaymentSaveError } = await import('../src/app/(main)/dashboard/finance/_components/use-finance-payments.ts');
const { useDashboardRealtime } = await import('../src/webnext/features/dashboard/hooks/useDashboardRealtime.ts');

const reviewedPayment = {
  id: 'fictional-payment', leadId: 'fictional-lead', agentKey: 'fixture-agent',
  clientName: 'Fictional Buyer', amount: 700, paymentMethod: 'Cash',
  paymentDate: '2026-12-22', referenceNumber: 'FIXTURE-REF', note: null,
  receiptProofPath: 'fixture/fictional-payment/fictional.pdf',
  proofReviewStatus: 'matched', proofReviewNote: 'Fictional verification',
};
const { id: reviewedPaymentId, ...expectedPaymentSnapshot } = reviewedPayment;
const correctionPayment = { ...reviewedPayment, loggedBy: 'fixture-user', status: 'approved', receiptNumber: 'FIXTURE-RECEIPT', correctionReason: null };
const { id: correctionPaymentId, ...expectedCorrectionSnapshot } = correctionPayment;

const keys = {
  queue: ['finance-payments', 'pending-approval', 'fixture-manager', true],
  finance: ['finance-overview', true, 'fixture-manager'],
  dataCheck: ['data-check-financial', 'fixture-manager', 'manager', false],
  financeReport: ['report-payments', { start: '2026-01-01', end: '2026-01-31' }, 'company'],
  master: ['leadsAll', 'fixture-manager', 'manager', 'projected-pipeline-register', 'master'],
  company: ['companyLeads', 'fixture-manager', 'manager', 'projected-pipeline-register', 'company'],
  own: ['leads', 'fixture-agent', 'agent', 'projected-pipeline-register', 'staff'],
  detail: ['lead', 'fixture-manager', 'manager', 'company', 'fictional'],
  payments: ['payments', 'scoped-v2', 'company', 'fixture-manager', 'manager', ['fictional']],
  history: ['payments', 'fictional', 'fixture-manager', 'manager', false],
  client360: ['payments', 'client360', 'fixture-manager', 'manager', false, ['fictional', 'other-deal']],
  foreignHistory: ['payments', 'unrelated-record', 'fixture-manager', 'manager', false],
  foreign360: ['payments', 'client360', 'fixture-manager', 'manager', false, ['unrelated-record']],
  clientRelated: ['clientRelatedData', 'fixture-manager', 'manager', ['fictional'], false],

  received: ['vision-home-payments-received', 'manager', 'fixture-manager', '2026-12-01', '2026-12-17'],
  priorReceived: ['vision-home-payments-received', 'manager', 'fixture-manager', '2026-11-01', '2026-11-17'],
  visionCurrent: ['vision-home-sales', 'fixture-manager', true, 'selected-month', '2026-12-01', '2026-12-17'],
  visionPrior: ['vision-home-sales', 'fixture-manager', true, 'selected-month', '2025-12-01', '2025-12-17'],
  visionRolling: ['vision-home-sales', 'fixture-manager', true, 'rolling-year', '2026-01-01', '2026-12-17'],
  visionFullyPaid: ['vision-home-fully-paid-receipts', 'manager', 'fixture-manager', [{id:'fictional'}]],
  visionOwn: ['vision-home-payments-received', 'agent', 'fixture-agent', '2026-12-01', '2026-12-17'],
  visionLeadCount: ['vision-home-leads-count', 'manager', 'fixture-manager', '2026-12-01', '2026-12-17'],
  visionInactive: ['vision-home-sales', 'fixture-manager', true, 'selected-month', '2026-10-01', '2026-10-31'],
  sales: ['salesReportData', 'master', 'fixture-manager', 'manager'],
  unrelated: ['profiles'],
  inactive: ['salesReportData', 'mine', 'another-fixture', 'agent'],
};

const visionAffected = ['received', 'priorReceived', 'visionCurrent', 'visionPrior', 'visionRolling', 'visionFullyPaid'];
const inactiveScopes = new Set(['inactive', 'visionInactive']);
function environment(t, { fail = false, role = 'manager', unpostedRpc, voidedPaymentId, initialPaid = 0 } = {}) {
  const cache = new QueryClient({ defaultOptions: { queries: { staleTime: 60000, retry: false } } });
  const cancel = [], cleanups = [], subscriptions = [], needed = [], mutations = [];
  let afterPaid = initialPaid, subscribed, onReportDone;
  const reportGate = new Promise((resolve) => { onReportDone = resolve; });
  const view = scope => scope === 'own' ? [] : scope === 'unrelated' ? 'unrelated' :
    scope === 'queue' ? (afterPaid ? [] : ['fictional-payment']) :
    scope === 'visionOwn' ? 120 : scope === 'visionLeadCount' ? 14 : afterPaid;
  for (const [scope, queryKey] of Object.entries(keys)) {
    cache.setQueryData(queryKey, view(scope));
    if (inactiveScopes.has(scope)) continue;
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
        if (fail) return { error: fail === true ? new Error('not posted in fixture') : fail };
        return { error: null };
      }
      if (name === 'finance_correct_client_payment_checked' && body.p_operation === 'void') {
        assert.deepEqual(body, { p_payment_id: correctionPaymentId, p_operation: 'void', p_expected: expectedCorrectionSnapshot,
          p_amount: null, p_payment_date: null, p_method: null, p_reference: null, p_note: null, p_reason: 'Fictional void' });
        mutations.push(name);
        afterPaid = 0;
        return { error: null };
      }
      assert.equal(name, 'finance_approve_client_payment_checked');
      assert.deepEqual(body, {
        p_payment_id: reviewedPaymentId,
        p_voided_payment_id: voidedPaymentId ?? null,
        p_expected: expectedPaymentSnapshot,
      });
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

async function assertFresh(env, { reconnected = false } = {}) {
  env.onReportDone();
  await new Promise(resolve => setImmediate(resolve));
  for (const scope of ['finance', 'financeReport', 'master', 'company', 'detail', 'payments', 'sales', 'dataCheck', ...visionAffected]) {
    assert.equal(env.cache.getQueryData(keys[scope]), 700, `${scope} reflects the same posted amount`);
  }
  assert.deepEqual(env.cache.getQueryData(keys.queue), []);
  assert.deepEqual(env.cache.getQueryData(keys.own), [], 'the other staff register cannot receive the Company record from the cache');
  assert.equal(env.cache.getQueryData(keys.unrelated), 'unrelated');
  assert.ok(!env.needed.includes('unrelated') && !env.needed.includes('inactive'));
  assert.equal(env.cache.getQueryState(keys.inactive).isInvalidated, true);
  assert.equal(env.cache.getQueryState(keys.visionInactive).isInvalidated, true);
  assert.ok(!env.needed.includes('visionInactive'));
  assert.equal(env.needed.includes('visionLeadCount'), reconnected);
  assert.equal(env.cache.getQueryData(keys.visionLeadCount), 14);
  assert.equal(env.cache.getQueryData(keys.visionOwn), 120, 'staff retain their own scoped total');
}

test('confirmed Finance approval refreshes scoped views without realtime or waiting for Sales', async t => {
  const e = environment(t);
  const receipt = await useApprovePayment().mutate({ payment: reviewedPayment });
  assert.deepEqual(receipt, { paidAfterApproval: 700, balanceAfterApproval: 900, contractTotalAtApproval: 1600, approvalSnapshotIsLegacy: false });
  assert.deepEqual(e.mutations, ['finance_approve_client_payment_checked']);
  assert.equal(e.cache.getQueryData(keys.sales), 0, 'slow report read has not blocked the confirmed approval');
  await assertFresh(e);
});

test('failed approval does not invalidate or update any view', async t => {
  const e = environment(t, { fail: true });
  await assert.rejects(useApprovePayment().mutate({ payment: reviewedPayment }), /not posted/);
  assert.deepEqual(e.needed, []);
  assert.equal(e.cache.getQueryData(keys.master), 0);
});

test('corrected approval sends the original payment and refreshes the allocation and correction lists', async t => {
  const voidedPaymentId = 'fictional-void';
  const e = environment(t, { voidedPaymentId });
  const allocationKey = ['allocationRequests', 'fixture-manager'];
  const correctionsKey = ['finance-allocation-corrections', 'fixture-manager', ['fictional']];
  e.cache.setQueryData(allocationKey, null);
  e.cache.setQueryData(correctionsKey, []);

  await useApprovePayment().mutate({ payment: reviewedPayment, voidedPaymentId });
  assert.deepEqual(e.mutations, ['finance_approve_client_payment_checked']);
  assert.equal(e.cache.getQueryState(allocationKey).isInvalidated, true);
  assert.equal(e.cache.getQueryState(correctionsKey).isInvalidated, true);
  await assertFresh(e);
});

test('voiding a posted payment refreshes active Home charts and receipts without manual reload', async t => {
  const e = environment(t, { initialPaid: 700 });
  await useVoidClientPayment().mutate({ payment: correctionPayment, reason: 'Fictional void' });
  e.onReportDone();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(e.mutations, ['finance_correct_client_payment_checked']);
  for (const scope of visionAffected) {
    assert.ok(e.needed.includes(scope), scope);
    assert.equal(e.cache.getQueryData(keys[scope]), 0, scope);
  }
  assert.equal(e.cache.getQueryData(keys.visionOwn), 120);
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
  await assertFresh(e, { reconnected: true });
});

test.after(() => resolution.deregister());

test('an uncertain request is resolved only through its exact server identity', async t => {
  environment(t);
  const sb = globalThis[namespace].client;
  const requestId = 'ba4690e8-91da-4b5b-bd74-b32350d2aa06';
  const savedId = '62367471-b4d8-453a-889b-c639f141d34e';
  sb.rpc = async (name, args) => {
    assert.equal(name, 'finance_find_client_payment_attempt');
    assert.equal(args.p_request_id, requestId);
    return {data:savedId,error:null};
  };
  assert.equal(await findSavedPaymentAttempt(requestId), savedId);
  sb.rpc = async () => ({data:null,error:null});
  assert.equal(await findSavedPaymentAttempt(requestId), null);
  sb.rpc = async () => ({data:null,error:Error('Offline')});
  await assert.rejects(findSavedPaymentAttempt(requestId), /could not be checked/);
  await assert.rejects(findSavedPaymentAttempt('invalid'), /cannot be checked/);
});

for (const [rpc, make, input] of [
  ['decline_payment', useDeclinePayment, {reason: 'Fixture'}],
  ['flag_payment_needs_correction', useFlagPaymentCorrection, {reason: 'Fixture'}],
  ['resubmit_payment', useResubmitPayment, {amount: 100, paymentMethod: 'cash', note: 'Fixture'}],
]) test(rpc + ' refreshes just Finance and matching client histories', async t => {
  const env = environment(t, {unpostedRpc: rpc});
  await make().mutate({...input,paymentId:'fictional-payment',leadId:'fictional'});
  assert.deepEqual(env.needed.sort(), ['client360','finance','financeReport','history','queue']);
});
test('a failed payment status change never clears or refreshes Finance views', async t => {
  const env = environment(t, {unpostedRpc:'decline_payment',fail:true});
  await assert.rejects(useDeclinePayment().mutate({paymentId:'fictional-payment',leadId:'fictional',reason:'Fixture'}),/not posted in fixture/);
  assert.deepEqual(env.needed,[]);
});

function proofFixture(sb, commands, failStage) {
  sb.auth = { getUser: async () => ({ data: { user: { id: 'fixture-account' } } }) };
  sb.rpc = async (name, params = {}) => {
    commands.push(name);
    if (name === 'finance_log_client_payment_v2') {
      assert.equal(params.p_lead_id, 'fictional');
      assert.equal(params.p_request_id, 'fictional-request');
      return { data: {payment_id:'fictional-saved-payment',created:true,status:'pending',has_proof:false}, error: null };
    }
    if (name === 'my_key') return { data: 'fixture-agent', error: null };
    assert.equal(name, 'finance_attach_client_payment_proof');
    assert.equal(params.p_payment_id, 'fictional-saved-payment');
    assert.match(params.p_object_path, /^fixture-agent\/fictional-saved-payment\/.+\.pdf$/);
    if (failStage === 'attach') throw Error('Fictional attachment interrupted');
    return { error: null };
  };
  sb.storage = { from(bucket) {
    assert.equal(bucket, 'payment-proofs');
    return { async upload(path, file, opts) {
      commands.push('upload-original-proof');
      assert.match(path, /^fixture-agent\/fictional-saved-payment\/.+\.pdf$/);
      assert.equal(file.name, 'proof.pdf');
      assert.equal(opts.upsert, false);
      return { error: failStage === 'upload' ? Error('Fictional upload refused') : null };
    } };
  } };
  return {lead:{id:'fictional',name:'Fixture',agentKey:'fixture-agent'},requestId:'fictional-request',amount:100,
    paymentMethod:'cash',paymentDate:'2026-12-06',note:'',referenceNumber:'',
    proofFile:new File(['%PDF-1.7\nfictional proof'],'proof.pdf',{type:'application/pdf'})};
}

for (const role of ['agent', 'manager']) test(`a new ${role} payment saves pending with proof and refreshes only unposted views`, async t => {
  const env = environment(t, { role });
  const commands = [];
  const input = proofFixture(globalThis[namespace].client, commands);
  globalThis[namespace].client.auth.getUser = async () => {
    commands.push('unexpected-identity-read');
    throw Error('Fictional account request failed');
  };
  const saved = await useLogPayment(role).mutate(input);
  assert.equal(saved.id, 'fictional-saved-payment');
  assert.equal(saved.status, 'pending');
  assert.deepEqual(commands, ['finance_log_client_payment_v2','my_key','upload-original-proof','finance_attach_client_payment_proof']);
  assert.deepEqual(env.needed.sort(), ['client360','finance','financeReport','history','queue']);
});

for (const failure of ['missing ID', 'response error', 'transport throw']) test(`an unconfirmed payment refreshes only its client and pending views: ${failure}`, async t => {
  const env = environment(t);
  const commands = [];
  const sb = globalThis[namespace].client;
  const input = proofFixture(sb, commands);
  const rpc = sb.rpc;
  sb.rpc = async (name, params) => {
    const response = await rpc(name, params);
    if (name !== 'finance_log_client_payment_v2') return response;
    if (failure === 'transport throw') throw Error('Fictional response lost');
    return {data: null, error: failure === 'response error' ? Error('Fictional response lost') : null};
  };
  await assert.rejects(useLogPayment('agent').mutate(input), UnconfirmedPaymentSaveError);
  assert.deepEqual(commands, ['finance_log_client_payment_v2']);
  assert.deepEqual(env.needed.sort(), ['client360','finance','financeReport','history','queue']);
});

test('a rejected proof before submission does not enter recovery or refresh views', async t => {
  const env = environment(t);
  const commands = [];
  const input = proofFixture(globalThis[namespace].client, commands);
  input.proofFile = new File(['bad-proof'], 'proof.txt', {type:'text/plain'});
  await assert.rejects(useLogPayment('agent').mutate(input), error => !(error instanceof UnconfirmedPaymentSaveError));
  assert.deepEqual(commands, []);
  assert.deepEqual(env.needed, []);
});

for (const failure of ['upload', 'attach']) test(`a saved entry with failed proof retains its ID: ${failure}`, async t => {
  const env = environment(t);
  const commands = [];
  const input = proofFixture(globalThis[namespace].client, commands, failure);
  await assert.rejects(useLogPayment('manager').mutate(input), error =>
    error instanceof PaymentProofAttachmentError && error.paymentId === 'fictional-saved-payment');
  assert.deepEqual(commands, ['finance_log_client_payment_v2','my_key','upload-original-proof',
    ...(failure === 'attach' ? ['finance_attach_client_payment_proof'] : [])]);
  assert.deepEqual(env.needed.sort(), ['client360','finance','financeReport','history','queue']);
});

test('proved unposted event refreshes the matching client only, not unrelated records or cash aggregates', async t => {
  const e = environment(t);
  useDashboardRealtime();
  const payment = e.subscriptions.find(x => x.filter.table === 'payments');
  payment.callback({
    eventType: 'UPDATE',
    old: { lead_id: 'fictional', status: 'needs_correction' },
    new: { lead_id: 'fictional', status: 'pending' },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(e.needed.sort(), ['client360','finance','financeReport','history','queue']);
});
test('an incomplete or potentially posted payment event still refreshes financial projections', async t => {
  const e = environment(t);
  useDashboardRealtime();
  e.setAfter();
  const payment = e.subscriptions.find(x => x.filter.table === 'payments');
  payment.callback({ eventType: 'UPDATE', old: { id: 'known' }, new: { lead_id: 'fictional', status: 'pending' } });
  await assertFresh(e);
});

for (const [allocationCorrection, procedure, code, message] of [
  [false, 'finance_void_client_payment', '23514', 'This payment affects an active plot allocation. Resolve the allocation first.'],
  [true, 'finance_void_payment_for_allocation_correction', '22023', 'Exactly one unassigned pending allocation is required. Review the allocation first.'],
]) test(procedure + ' surfaces a known allocation refusal without refreshing unchanged records', async t => {
  const env = environment(t, { unpostedRpc: 'finance_correct_client_payment_checked', fail: { code, message } });
  await assert.rejects(
    useVoidClientPayment().mutate({ payment: correctionPayment, reason: 'Synthetic correction reason', allocationCorrection }),
    error => error instanceof Error && error.message === message,
  );
  assert.deepEqual(env.mutations, ['finance_correct_client_payment_checked']);
  assert.deepEqual(env.needed, []);
});

test('an unrelated database check failure keeps the generic dialog fallback', async t => {
  const failure = { code: '23514', message: 'Unexpected synthetic database detail' };
  const env = environment(t, { unpostedRpc: 'finance_correct_client_payment_checked', fail: failure });
  await assert.rejects(
    useVoidClientPayment().mutate({ payment: correctionPayment, reason: 'Synthetic correction reason' }),
    error => error === failure && !(error instanceof Error),
  );
  assert.deepEqual(env.needed, []);
});

test('a stale payment correction is rejected before refreshing posted totals', async t => {
  const failure = { code: '40001', message: 'Payment changed. Close this correction and reopen the current entry.' };
  const env = environment(t, { unpostedRpc: 'finance_correct_client_payment_checked', fail: failure });
  const payment = { ...correctionPayment, status: 'pending' };
  await assert.rejects(useEditClientPayment().mutate({ payment, amount: 800, paymentDate: '2026-12-22',
    method: 'Cash', reference: 'FIXTURE-REF', note: '', reason: 'Fictional correction' }), error => error === failure);
  assert.deepEqual(env.mutations, ['finance_correct_client_payment_checked']);
  assert.deepEqual(env.needed, []);
});
