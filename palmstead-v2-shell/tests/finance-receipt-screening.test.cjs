const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/app/(main)/dashboard/finance/_components/receipt-check.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const moduleExports = {};
vm.runInNewContext(compiled, { exports: moduleExports });
const check = moduleExports.checkReceiptText;

test('direct client proof with matching amount and reference is relevant', () => {
  const result = check('Bank transfer successful. Receipt GHS 1,250.00. Payer John Doe. Ref ABCD1234', {
    amount: 1250, merchant: 'John Doe', reference: 'ABCD1234',
  });
  assert.equal(result.paymentSignal, 'found');
  assert.equal(result.amount, 'found');
  assert.equal(result.merchant, 'found');
  assert.equal(result.reference, 'found');
});

test('third-party payment can match a declared payer without matching the client name', () => {
  const result = check('MoMo transaction successful. Amount: 1,250.00 from Jane Smith', {
    amount: 1250, merchant: 'John Doe', payerName: 'Jane Smith', reference: '',
  });
  assert.equal(result.paymentSignal, 'found');
  assert.equal(result.amount, 'found');
  assert.equal(result.merchant, 'not_found');
  assert.equal(result.payer, 'found');
});

test('an invoice is not classified as completed payment evidence', () => {
  const result = check('Invoice for office supplies. GHS 1,250.00. John Doe', {
    amount: 1250, merchant: 'John Doe', reference: '',
  });
  assert.equal(result.paymentSignal, 'not_found');
});

test('a real-looking transfer with a different amount must not match', () => {
  const result = check('Bank transfer successful. GHS 500.00. John Doe', {
    amount: 1250, merchant: 'John Doe', reference: '',
  });
  assert.equal(result.amount, 'not_found');
});

test('unreadable text cannot be treated as a match', () => {
  const result = check('?', { amount: 1250, merchant: 'John Doe', reference: '' });
  assert.equal(result.amount, 'unreadable');
  assert.equal(result.paymentSignal, 'unreadable');
});
