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
const classify = moduleExports.classifyReceipt;
const canSubmit = moduleExports.canSubmitReceiptEvidence;

test('direct client proof with matching amount and reference is relevant', () => {
  const result = check('Bank transfer successful. Receipt GHS 1,250.00. Payer John Doe. Ref ABCD1234', {
    amount: 1250, merchant: 'John Doe', reference: 'ABCD1234',
  });
  assert.equal(result.paymentSignal, 'found');
  assert.equal(result.amount, 'found');
  assert.equal(result.merchant, 'found');
  assert.equal(result.reference, 'found');
  assert.equal(classify(result), 'matched');
});

test('third-party payment can match a declared payer without matching the client name', () => {
  const result = check('MoMo transaction successful. Amount: 1,250.00 from Jane Smith', {
    amount: 1250, merchant: 'John Doe', payerName: 'Jane Smith', reference: '',
  });
  assert.equal(result.paymentSignal, 'found');
  assert.equal(result.amount, 'found');
  assert.equal(result.merchant, 'not_found');
  assert.equal(result.payer, 'found');
  assert.equal(classify(result), 'matched');
});

test('an invoice is not classified as completed payment evidence', () => {
  const result = check('Invoice for office supplies. GHS 1,250.00. John Doe', {
    amount: 1250, merchant: 'John Doe', reference: '',
  });
  assert.equal(result.paymentSignal, 'not_found');
  assert.equal(classify(result), 'unrelated');
});

test('a real-looking transfer with a different amount must not match', () => {
  const result = check('Bank transfer successful. GHS 500.00. John Doe', {
    amount: 1250, merchant: 'John Doe', reference: '',
  });
  assert.equal(result.amount, 'not_found');
  assert.equal(classify(result), 'unrelated');
});

test('unreadable text cannot be treated as a match', () => {
  const result = check('?', { amount: 1250, merchant: 'John Doe', reference: '' });
  assert.equal(result.amount, 'unreadable');
  assert.equal(result.paymentSignal, 'unreadable');
  assert.equal(classify(result), 'unreadable');
});

test('a bank transfer paid by another person stays available for review', () => {
  const result = check('Transfer completed. Amount paid: GHC 1,250.00. Sender Ama Mensah. Beneficiary Trulander JSF Limited', {
    amount: 1250, merchant: 'John Doe', reference: '',
  });
  assert.equal(result.amount, 'found');
  assert.equal(classify(result), 'review');
});

test('the claimed amount must still match even when the client name appears', () => {
  const result = check('MoMo transfer successful. Amount: 950.00. John Doe', {
    amount: 1250, merchant: 'John Doe', reference: '',
  });
  assert.equal(classify(result), 'unrelated');
});

test('failed, pending and reversed payment documents cannot be accepted as completed proof', () => {
  for (const status of ['failed', 'pending', 'reversed', 'not paid', 'not completed',
    'processing', 'queued', 'ongoing', 'abandoned', 'rejected', 'timeout', 'not successful']) {
    const result = check(`Bank receipt. Transaction ${status}. GHS 1,250.00. John Doe`, {
      amount: 1250, merchant: 'John Doe', reference: '', clientPayment: true,
    });
    assert.equal(result.negativeStatus, true);
    assert.equal(result.paymentSignal, 'not_found');
    assert.equal(classify(result), 'unrelated');
    assert.equal(canSubmit(result, classify(result), true, 100), false);
  }
});

test('a documented exception still permits Management review of unclear evidence', () => {
  const unclear = check('Bank transfer completed. GHS 1,250.00. Payer Jane Smith.', {
    amount: 1250, merchant: 'John Doe', reference: '', clientPayment: true,
  });
  assert.equal(classify(unclear), 'review');
  assert.equal(canSubmit(unclear, classify(unclear), false, 19), false);
  assert.equal(canSubmit(unclear, classify(unclear), false, 20), true);
  const unrelated = check('Bank transfer completed. GHS 1,250.00. Unknown payer.', {
    amount: 1250, merchant: 'John Doe', reference: '', clientPayment: true,
  });
  assert.equal(canSubmit(unrelated, classify(unrelated), false, 100), true);
  const wrongAmount = check('Bank transfer completed. GHS 5.00. John Doe.', {
    amount: 1250, merchant: 'John Doe', reference: '', clientPayment: true,
  });
  assert.equal(canSubmit(wrongAmount, classify(wrongAmount), false, 100), false);
  assert.equal(canSubmit(wrongAmount, classify(wrongAmount), true, 100), true);
});

test('a generated failed-payment PDF is rejected after PDF text extraction', async () => {
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([400, 260]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText('QA SYNTHETIC RECEIPT - NOT A REAL PAYMENT', { x: 30, y: 205, font, size: 12 });
  page.drawText('Bank receipt. Transaction FAILED. GHS 1,250.00. John Doe.', { x: 30, y: 175, font, size: 11 });
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const document = await getDocument({ data: new Uint8Array(await pdf.save()) }).promise;
  try {
    const content = await (await document.getPage(1)).getTextContent();
    const text = content.items.map((item) => 'str' in item ? item.str : '').join(' ');
    const result = check(text, { amount: 1250, merchant: 'John Doe', reference: '', clientPayment: true });
    assert.equal(result.amount, 'found');
    assert.equal(result.negativeStatus, true);
    assert.equal(classify(result), 'unrelated');
  } finally {
    await document.destroy();
  }
});

test('proof content must match its claimed PDF, PNG or JPEG type', async () => {
  const fileSource = fs.readFileSync(path.join(__dirname, '../src/app/(main)/dashboard/finance/_components/receipt-file.ts'), 'utf8');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fileSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, { exports });
  const validate = exports.validatePaymentProofContent;
  await assert.rejects(validate(new File(['<html>Not a receipt</html>'], 'bank.pdf', {type:'application/pdf'})), /not a valid PDF/);
  await assert.rejects(validate(new File(['wrong image'], 'bank.png', {type:'image/png'})), /not a valid PDF/);
  assert.equal(await validate(new File(['%PDF-1.7\nsynthetic'], 'bank.pdf', {type:'application/pdf'})), 'application/pdf');
  assert.equal(await validate(new File(['%PDF-1.7\nsynthetic'], 'bank.pdf', {type:'application/octet-stream'})), 'application/pdf');
  assert.equal(await validate(new File([Uint8Array.from([137,80,78,71,13,10,26,10,1])], 'bank.png', {type:'image/png'})), 'image/png');
  assert.equal(await validate(new File([Uint8Array.from([255,216,255,1])], 'bank.jpg', {type:'image/jpeg'})), 'image/jpeg');
});

test('a fee or total including fees is not a positive payment match', () => {
  const statement = 'Bank transfer successful. Amount transferred: GHS 1,250.00. Fee: GHS 12.00. Total debited: GHS 1,262.00. John Doe. Ref ABCD1234';
  for (const amount of [12, 1250, 1262]) {
    const result = check(statement, { amount, clientPayment:true, merchant: 'John Doe', reference: 'ABCD1234' });
    assert.equal(result.needsAmountReview, true);
    assert.equal(classify(result), 'review');
  }
  assert.equal(classify(check('Bank transfer fee GHS 12.00. John Doe', {amount:12,clientPayment:true, merchant:'John Doe',reference:''})), 'review');
});

test('conflicting or partial reference does not get a positive label', () => {
  const statement = 'Bank transfer successful. Amount: GHS 1,250.00. John Doe. Ref ABCD12345';
  assert.equal(classify(check(statement, {amount:1250,clientPayment:true, merchant:'John Doe',reference:'ABCD12345'})), 'matched');
  for (const ref of ['WXYZ1234', 'ABCD1234']) {
    const result = check(statement, {amount:1250,clientPayment:true, merchant:'John Doe',reference:ref});
    assert.equal(result.reference, 'not_found');
    assert.equal(result.needsReferenceReview, true);
    assert.equal(classify(result), 'review');
  }
});

test('logs no pending payment for invalid files and retains the ID for a real upload error', async () => {
  const dir = path.join(__dirname, '../src/app/(main)/dashboard/finance/_components');
  const load = (name, imports) => {
    const output = ts.transpileModule(fs.readFileSync(path.join(dir, name), 'utf8'), {
      compilerOptions: {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
    }).outputText;
    const exports = {};
    vm.runInNewContext(output, { exports, require: imports, crypto });
    return exports;
  };
  const fileRules = load('receipt-file.ts', () => {throw Error('Unexpected import');});
  const calls = [];
  const active = load('use-finance-payments.ts', (name) => {
    if (name === './receipt-file') return fileRules;
    if (name === '@tanstack/react-query') return {useQueryClient: () => ({}),useMutation: (options) => options};
    if (name === '@/lib/supabase.client') return {requireSupabase: () => ({
      rpc:async (name) => { calls.push(name); return {data:name === 'my_key' ? 'fixture' :
        {payment_id:'payment-fixture',created:true,status:'pending',has_proof:false}}; },
      storage:{from: () => ({upload:async () => {calls.push('upload');return {error:Error('Offline fixture')};}})},
    })};
    return {};
  });
  const submit = active.useLogPayment('agent').mutationFn;
  const fields = {lead:{id:'lead-fixture'},requestId:'request-fixture',amount:1250,paymentDate:'2026-12-22'};
  assert.equal(fileRules.validatePaymentProofFile(new File(['%PDF-fixture'],'proof.pdf')), 'application/pdf');
  for (const proofFile of [
    new File([Buffer.alloc(5*1024*1024+1)],'oversize.pdf'),
    new File(['unsupported'],'invalid.svg',{type:'image/svg+xml'}),
    new File([],'empty.pdf'),
    new File(['a renamed document'],'bank.pdf',{type:'application/pdf'}),
  ]) await assert.rejects(submit({...fields,proofFile}), /PDF, JPEG or PNG|not a valid PDF/);
  assert.deepEqual(calls, []);
  await assert.rejects(submit({...fields,proofFile:new File(['%PDF-fixture'],'proof.pdf')}), e => e.paymentId === 'payment-fixture');
  assert.deepEqual(calls, ['finance_log_client_payment_v2','my_key','upload']);
});

test('a retry reuses the server payment and does not attach another proof', async () => {
  const dir = path.join(__dirname, '../src/app/(main)/dashboard/finance/_components');
  const output = ts.transpileModule(fs.readFileSync(path.join(dir, 'use-finance-payments.ts'), 'utf8'), {
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
  }).outputText;
  const exports = {};
  const calls = [];
  vm.runInNewContext(output,{exports,require:(name) => name === './receipt-file' ? {
    validatePaymentProofContent:async () => 'application/pdf',
  } : name === '@tanstack/react-query' ? {useQueryClient:() => ({}),useMutation:(options) => options} :
    name === '@/lib/supabase.client' ? {requireSupabase:() => ({
      rpc:async (name,args) => {calls.push([name,args.p_request_id]);return {data:{payment_id:'same-id',created:false,status:'pending',has_proof:true}};},
      storage:{from(){assert.fail('Already attached proof must not upload again');}},
    })} : {}});
  const input = {lead:{id:'lead-fixture'},requestId:'same-request',amount:1250,paymentDate:'2026-12-22',
    paymentMethod:'Cash',referenceNumber:'',note:'',proofFile:new File(['%PDF-fixture'],'proof.pdf')};
  const result = await exports.useLogPayment('agent').mutationFn(input);
  assert.equal(result.id,'same-id');
  assert.equal(result.existing,true);
  assert.deepEqual(calls,[['finance_log_client_payment_v2','same-request']]);
});

test('saved-payment recovery only reads the exact entry for its authenticated recorder', async () => {
  const dir = path.join(__dirname, '../src/app/(main)/dashboard/finance/_components');
  const output = ts.transpileModule(fs.readFileSync(path.join(dir, 'use-finance-payments.ts'), 'utf8'), {
    compilerOptions: {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
  }).outputText;
  const exports = {};
  const calls = [];
  let actor = 'fictional-recorder';
  let data = {id:'saved-id',lead_id:'fixture',logged_by:actor,client_name:'Fictional client',amount:'1250.25',status:'pending',receipt_proof_path:null,leads:null};
  let error = null;
  const read = {
    select() { return this; },
    eq(column,value) { calls.push([column,value]); return this; },
    async maybeSingle() { return {data,error}; },
  };
  vm.runInNewContext(output,{exports,require:(name) => name === '@/lib/supabase.client' ? {
    requireSupabase: () => ({auth:{getUser: async () => ({ data:{user:actor ? {id:actor} : null},error:null })},
      from(table) {assert.equal(table,'payments');return read;},
      rpc(){assert.fail('Recovery must not log or alter any payment');}}),
  } : {}});
  const recover = exports.readSavedPaymentProofRecovery;
  const missing = await recover('saved-id');
  assert.equal(missing.status,'pending');
  assert.equal(missing.receiptProofPath,null);
  assert.equal(missing.amount,1250.25);
  assert.deepEqual(calls,[['id','saved-id'],['logged_by','fictional-recorder']]);
  data = {...data,receipt_proof_path:'fixture/prior-proof.pdf'};
  assert.equal((await recover('saved-id')).receiptProofPath,'fixture/prior-proof.pdf');
  data = {...data,status:'approved'};
  assert.equal((await recover('saved-id')).status,'approved');
  await assert.rejects(recover('different-id'), /could not be confirmed/);
  data = {...data,logged_by:'another-staff'};
  await assert.rejects(recover('saved-id'), /could not be confirmed/);
  data = null;
  error = new Error('Offline fixture');
  await assert.rejects(recover('saved-id'), /could not be confirmed/);
  actor = null;
  await assert.rejects(recover('saved-id'), /Sign in again/);
});
