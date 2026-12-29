const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = (file) => fs.readFileSync(new URL(file, `file://${__filename}`), 'utf8');
function load(text, imports = {}, bindings = {}) {
  const exports = {};
  const compiled = ts.transpileModule(text, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(compiled, { exports, ...bindings, require: (name) => imports[name] });
  return exports;
}
const { describePaymentStatus } = load(source('../src/webnext/features/payments/lib/paymentStatus.ts'));
const pairs = [
  ['approved', 'Approved'],
  ['pending', 'Pending'],
  ['needs_correction', 'Needs correction'],
  ['declined', 'Declined'],
  ['voided', 'Voided'],
  [undefined, 'Status not recorded'],
  ['constructor', 'Status not recorded'],
];

test('only explicitly approved statuses are presented as posted', () => {
  for (const [value, label] of pairs) {
    const result = describePaymentStatus(value);
    assert.equal(result.label, label);
    assert.equal(result.isApproved, value === 'approved');
  }
});

test('Pipeline payment history keeps all labels but offers receipts and credits only for approved payments', () => {
  const file = source('../src/webnext/features/pipeline/screens/PipelineDetailScreen.tsx');
  const start = file.indexOf('export function PaymentHistorySection(');
  const end = file.indexOf('// Master Spec Section 4', start);
  assert.ok(start > 0 && end > start);
  const jsx = (type, props) => ({ type, props });
  const { PaymentHistorySection } = load(file.slice(start, end), {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
  }, {
    describePaymentStatus, useCanLogPayments: () => false, useDownloadReceipt: () => ({}),
    useSessionStore: pick => pick({ profile: { role: 'manager', key: 'fixture-manager' }, demoMode: false }),
    usePaymentCorrectionLinks: (key, ids) => {
      assert.equal(key, 'fixture-manager');
      assert.equal(ids.join(','), 'payment');
      return { data: new Map([['payment', 'Replaced by RCT-REPLACEMENT']]) };
    },
    useIssueReceiptLink: () => ({}), useState: () => [null, () => {}],
    styles: new Proxy({}, { get: (_, key) => key }),
    Download: 'download-icon', Link2: 'link-icon', Check: 'check-icon',
    ghs: () => 'GHS 25', formatPipelineAmount: value => value.toFixed(2),
  });
  function descendants(x) {
    return Array.isArray(x) ? x.flatMap(descendants) : x?.props ? [x, ...descendants(x.props.children)] : [];
  }
  for (const [status, label] of pairs) {
    const elements = descendants(PaymentHistorySection({ lead: { id: 'fixture' }, payments: [
      { id: 'payment', status, date: '2026-12-01', amount: 25, receiptNumber: 'fixture-receipt', voidReason: 'Fixture duplicate transfer' },
    ] }));
    assert.ok(elements.some(el => el.props.children === label));
    assert.ok(elements.some(el => el.props.children === 'Replaced by RCT-REPLACEMENT'));
    assert.equal(elements.some(el => Array.isArray(el.props.children) && el.props.children.join('') === 'Void reason: Fixture duplicate transfer'), status === 'voided');
    assert.equal(elements.filter(el => el.type === 'button').map(el => el.props.title).length,
      status === 'approved' ? 2 : 0);
    const amount = elements.find(el => el.props.className?.startsWith('historyAmt'));
    assert.equal(amount.props.children.join(''), status === 'approved' ? '+GHS 25.00' : 'GHS 25.00');
  }
});

test('Company Leads and My Pipeline use the same payment history component', () => {
  const screen = source('../src/webnext/shared/ui/LeadClientScreen.tsx');
  const company = source('../src/app/(main)/dashboard/company-leads/(list)/[id]/page.tsx');
  const pipeline = source('../src/app/(main)/dashboard/pipeline/(list)/[id]/page.tsx');
  for (const page of [company, pipeline]) assert.match(page, /LeadClientScreen/);
  assert.match(screen, /<PaymentHistorySection lead=\{verifiedLead\}/);
});

test('client PDF keeps the approval-only original archive gates while using consistent labels', () => {
  const dossier = source('../src/webnext/features/pipeline/lib/clientDossier.ts');
  assert.match(dossier, /payments\.filter\(approvedReceipt\)/);
  assert.match(dossier, /row\.status === 'approved'/);
  assert.match(dossier, /describePaymentStatus\(row\.status\)\.label/);
  const management = source('../src/webnext/features/clients/lib/clientDossierPdf.ts');
  assert.match(management, /describePaymentStatus\(payment.status\)\.label/);
});
