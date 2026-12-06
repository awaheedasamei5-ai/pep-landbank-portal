/* Actual client PDF dialog on a loopback Next app. All account, database,
 * and object data is fictional; no real network or write is allowed. */
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium, expect } = require('@playwright/test');
const { jsPDF } = require('jspdf');

const origin = process.env.PALMSTEAD_PIPELINE_ORIGIN || 'http://127.0.0.1:21720';
const api = process.env.PALMSTEAD_PIPELINE_API || 'http://127.0.0.1:21721';
assert.equal(new URL(origin).hostname, '127.0.0.1');
assert.equal(new URL(api).hostname, '127.0.0.1');
assert.notEqual(origin, api);
const id = n => 'cd102010-1234-4abc-8010-' + String(n).padStart(12, '0');
const staff = { id: id(1), agent_key: 'fixture-archive-staff', name: 'Staff Fictional', role: 'agent', email: 'a@example.test', active: true };
const privateMode = process.env.PALMSTEAD_PRIVATE_QUOTATION_BROWSER === 'true';
const manager = { id: id(2), agent_key: 'fixture-archive-manager', name: 'Manager Fictional', role: 'manager', email: 'm@example.test', active: true };
const target = {
  id: id(100), version: 7, agent_key: staff.agent_key, name: 'Fictional Dossier Lead', contact: '0200000000', client_no: 'DEMO-001',
  date_added: '2026-11-01', plot_type: 'Half Plot', no_plots: 1.5, grand_total: 55000, amt_paid: 2000, address: 'Fictional Location',
  kyc: { nationality: 'Ghanaian', occupation: 'Modelmaker', idNumber: 'FIXTURE-GOV-ID-12345678' },
};
const sameName = { ...target, id: id(101), agent_key: 'fixture-other', contact: '0000000001' };
const company = { ...target, id: id(102), agent_key: 'company', name: 'Fictional Company Client' };
const payment = { id: id(501), lead_id: target.id, payment_date: '2026-11-05', amount: 1000, status: 'approved', receipt_number: 'RCT-000001' };
const second = { ...payment, id: id(502), payment_date: '2026-11-06', receipt_number: 'RCT-000002' };
const noArchive = { ...payment, id: id(503), payment_date: '2026-11-07', receipt_number: 'RCT-000003' };
const proofUpload = 'fixture-archive-staff/upload-record.pdf';
const pending = { ...payment, id: id(504), payment_date: '2026-11-08', status: 'pending', receipt_number: 'RCT-000004' };
const lastPaid = { ...payment, id: id(500), payment_date: '2026-11-21', amount: 1750, receipt_number: 'RCT-000005' };
const allocation = { id: id(364), lead_id: target.id, status: 'Allocated', plot_number: 'TEST-102', created_at: '2026-11-02',
  resolved_at: '2026-11-03', allocated_by: 'Fictional Approver', auth_doc_uploaded_by: staff.agent_key,
  auth_doc_uploaded_at: '2026-11-03T08:00:00Z', auth_doc_photo_path: `${staff.agent_key}/${id(364)}.png` };
const contractPath = `${target.id}/standard-${id(201)}.pdf`;
const companyContractPath = `${company.id}/standard-${id(202)}.pdf`;
const voidedPath = `${target.id}/standard-${id(203)}.pdf`;
const quotePath = `${target.id}/Quotation_Dossier_Fixture_2026-11-10.pdf-1794339600000.pdf`;
const receiptPath = `${payment.id}/receipt-${payment.receipt_number}.pdf`;
const revisedReceiptPath = `${payment.id}/receipt-1794339600001.pdf`;
const lastReceiptPath = `${lastPaid.id}/receipt-${lastPaid.receipt_number}.pdf`;
const unavailableReceiptPath = `${second.id}/receipt-${second.receipt_number}.pdf`;
const saved = (parent, index, pathname, date = '2026-11-10T08:00:00Z') =>
  ({ id: id(index), lead_id: parent.id, pdf_storage_path: pathname, generated_at: date, generated_by_name: 'Fictional issuer', voided_at: null });
const linked = (paymentId, index, pathname) => ({ payment_id: paymentId, id: id(index), storage_path: pathname, created_at: '2026-11-10T08:00:00Z' });
const rows = {
  leads: [target, sameName, company],
  app_config: [{ id: 1 }],
  contract_generations: [
    saved(target, 301, contractPath),
    saved(company, 302, companyContractPath),
    { ...saved(target, 303, voidedPath), voided_at: '2026-11-11T08:00:00Z' },
    saved(target, 304, null),
    saved(target, 305, `${sameName.id}/standard-${id(205)}.pdf`),
  ],
  quotation_share_links: [
    { id: id(311), lead_id: target.id, storage_path: quotePath, created_at: '2026-11-10T08:00:00Z', token: 'NEVER_EXPORT_TOKEN' },
    { id: id(312), lead_id: null, storage_path: 'walk-in/not-linked.pdf', created_at: '2026-11-09T08:00:00Z' },
  ],
  plots: [{ id: id(361), lead_id: target.id, plot_number: 'TEST-102', plot_type: 'Half Plot', site: 'Fictional Enclave', status: 'Allocated' }],
  allocation_requests: [allocation, { ...allocation, id: id(365), plot_number: 'UNVERIFIED-5',
    auth_doc_photo_path: `${staff.agent_key}/${id(365)}.png` }],
  payments: [lastPaid, { ...payment, receipt_proof_path: proofUpload }, second, noArchive, pending],
  receipt_share_links: [
    linked(payment.id, 321, receiptPath), linked(payment.id, 322, revisedReceiptPath),
    linked(lastPaid.id, 320, lastReceiptPath), linked(second.id, 323, unavailableReceiptPath), linked(pending.id, 324, `${pending.id}/receipt-${pending.receipt_number}.pdf`),
  ],
  lead_conversations: [{ id: id(401), lead_id: target.id, channel: 'In person', body: 'Fictional conversation for exact client only.', created_at: '2026-11-12T09:00:00Z' }],
};

async function makePdf(texts) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const font = fs.readFileSync(path.join(__dirname, '../public/fonts/DejaVuSans-Dossier.ttf')).toString('base64');
  doc.addFileToVFS('SyntheticSans.ttf', font);
  doc.addFont('SyntheticSans.ttf', 'SyntheticSans', 'normal');
  doc.setFont('SyntheticSans', 'normal');
  const text = (content, x, y, size, color) => doc.setFontSize(size).setTextColor(color).text(content, x, y);
  const teal = '#145457', ink = '#232E3A';
  for (const [index, label] of texts.entries()) {
    if (index) doc.addPage();
    const title = label.includes('QUOTATION') ? 'Quotation' : label.includes('CONTRACT') ? 'Contract of sale' : label.includes('RECEIPT') ? 'Payment receipt' : 'Saved authorization sheet';
    doc.setFillColor(teal).rect(0, 0, 210, 31, 'F');
    text('FICTIONAL ENCLAVE  /  SYNTHETIC QA FIXTURE', 14, 13, 8, '#FFFFFF');
    text(title, 14, 25, 22, '#FFFFFF');
    text(label, 14, 45, 11, ink);
    doc.setFillColor('#EEF6F6').rect(14, 56, 182, 39, 'F');
    for (const [i, field] of ['Client record: Fictional Dossier Lead (DEMO-001)', 'Site: Fictional Enclave', 'Plot requirement: 3 half plots'].entries()) {
      text(field, 19, 66 + i * 10, 11, ink);
    }
    doc.setDrawColor(teal).setLineWidth(0.4).line(14, 112, 196, 112);
    text('Saved source content - demonstration only', 14, 122, 13, teal);
    text('Fictional source pages illustrate the archived document position.', 14, 133, 10, ink);
    text('No real person, transaction, authorization, or signature is represented.', 14, 142, 10, ink);
    text('SYNTHETIC  /  NOT VALID FOR ISSUE', 14, 280, 8, teal);
  }
  return Buffer.from(doc.output('arraybuffer'));
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

(async () => {
  const assets = new Map(Object.entries({
    [`contract-pdfs/${contractPath}`]: ['FICTIONAL CONTRACT ORIGINAL PAGE 1', 'FICTIONAL CONTRACT ORIGINAL PAGE 2'],
    [`contract-pdfs/${companyContractPath}`]: ['FICTIONAL COMPANY CONTRACT'],
    [`contract-pdfs/${voidedPath}`]: ['VOIDED DO NOT INCLUDE'],
    [`quotation-pdfs/${quotePath}`]: ['FICTIONAL QUOTATION ORIGINAL'],
    [`payment-receipts/${receiptPath}`]: ['FICTIONAL APPROVED RECEIPT ORIGINAL'],
    [`payment-receipts/${revisedReceiptPath}`]: ['FICTIONAL RECEIPT SAVED SECOND VERSION'],
    [`payment-receipts/${lastReceiptPath}`]: ['FICTIONAL LATEST PAYMENT RECEIPT'],
  }));
  const bytes = new Map(await Promise.all([...assets].map(async ([key, labels]) => [key, await makePdf(labels)])));
  const scanKey = `allocation-auth-docs/${allocation.auth_doc_photo_path}`;
  const scanPdf = await makePdf(['FICTIONAL SAVED AUTHORIZATION SCAN', 'SAMPLE ONLY']);
  bytes.set(scanKey, execFileSync('pdftoppm', ['-singlefile', '-png', '-r', '85', '-'], { input: scanPdf }));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-dossier-fixture-'));
  const browser = await chromium.launch({
    executablePath: process.env.PALMSTEAD_PIPELINE_CHROMIUM || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking'],
  });
  const states = [
    { role: 'manager', who: manager, lead: target, expected: [contractPath, ...(!privateMode ? [quotePath] : []), allocation.auth_doc_photo_path, receiptPath, revisedReceiptPath, lastReceiptPath] },
    { role: 'staff', who: staff, lead: target, expected: [contractPath, allocation.auth_doc_photo_path] },
    { role: 'identity', who: staff, lead: target, expected: [] },
    { role: 'company', who: manager, lead: company, expected: [companyContractPath] },
    { role: 'stale', who: manager, lead: target, expected: [] },
  ];
  const subset = process.env.PALMSTEAD_DOSSIER_SCENARIO;
  try {
    for (const scenario of states.filter(s => !subset || s.role === subset)) {
      const { who, role, lead } = scenario;
      const context = await browser.newContext({
        viewport: role === 'staff' ? { width: 390, height: 844 } : { width: 1350, height: 940 }, serviceWorkers: 'block', acceptDownloads: true,
      });
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const token = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ exp, sub: who.id, role: 'authenticated' })).toString('base64url'), 'local-only'].join('.');
      const session = { access_token: token, refresh_token: 'local-only', token_type: 'bearer', expires_in: 3600, expires_at: exp,
        user: { id: who.id, email: who.email, app_metadata: {}, user_metadata: {}, role: 'authenticated', aud: 'authenticated' } };
      await context.addInitScript(({ session, who }) => {
        localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
        localStorage.setItem('palmstead_v2_session', JSON.stringify({ state: { profile: { key: who.agent_key, name: who.name, role: who.role, active: true } }, version: 0 }));
      }, { session, who });
      await context.routeWebSocket(u => u.hostname === '127.0.0.1' && u.port === new URL(api).port, ws => ws.close());
      const reads = [];
      const saveCalls = [], extraWrites = [];
      const privateVersions = [];
      const privateReads = [];
      const downloads = [];
      const infoRequests = new Map();
      await context.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin === origin) return ['GET', 'HEAD'].includes(req.method()) ? route.continue() : route.abort();
        if (url.origin !== api) return route.abort();
        const cors = { 'access-control-allow-origin': origin, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS', 'access-control-expose-headers': 'content-range' };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const json = (data, status = 200, headers = {}) => route.fulfill({ status, headers: { ...cors, ...headers }, json: data });
        const visible = data => {
          const offset = Number(url.searchParams.get('offset') ?? 0);
          const limit = Number(url.searchParams.get('limit') ?? 1000);
          const part = data.slice(offset, offset + limit);
          return json(part, 200, { 'content-range': (part.length ? offset + '-' + (offset + part.length - 1) : '*') + '/' + data.length });
        };
        if (url.pathname === '/auth/v1/user') return json(session.user);
        const table = url.pathname.split('/').at(-1);
        if (table === 'has_permission') return json(who.role === 'manager');
        if (privateMode && table === 'ai-insights') return json({ message: 'Unrelated shell provider disabled in fixture' }, 503);
        if (table === 'profiles' && req.method() === 'PATCH' && Object.keys(req.postDataJSON() ?? {}).join() === 'last_seen_at') return route.fulfill({ status: 204, headers: cors });
        if (privateMode && table === 'can_use_pipeline_quotation_pilot') {
          return json(role === 'manager');
        }
        if (privateMode && table === 'private-quotation-original' && req.postDataJSON()?.operation === 'save') {
          assert.equal(who.role, 'manager');
          assert.equal(req.method(), 'POST');
          const draft = req.postDataJSON();
          assert.equal(draft.lead_id, lead.id);
          assert.equal(draft.actor_id, who.id);
          assert.equal(draft.expected_owner, lead.agent_key);
          assert.equal(draft.source_lead_version, lead.version);
          const bytes = Buffer.from(draft.pdf_base64, 'base64');
          assert.equal(hash(bytes), draft.sha256);
          saveCalls.push(draft);
          const result = {
            archive_id: id(705), lead_id: lead.id, version_no: 1, archived_at: '2026-11-10T09:00:00Z',
            source_lead_version: lead.version, byte_length: bytes.length, content_sha256: hash(bytes),
          };
          if (saveCalls.length === 1) {
            privateVersions.push({ result, bytes });
            return json({ code: 'TRANSIENT', message: 'Readback timeout after committed write' }, 503);
          }
          assert.deepEqual(draft, saveCalls[0], 'retry gets same bytes and request ID');
          return json([result]);
        }
        if (privateMode && (table === 'list_pipeline_quotation_versions' ||
            table === 'private-quotation-original' && req.postDataJSON()?.operation === 'read')) {
          assert.equal(who.role, 'manager');
          const body = req.postDataJSON();
          assert.equal(body.p_lead_id ?? body.lead_id, lead.id);
          privateReads.push(table);
          if (table.startsWith('list_')) return json(privateVersions.map(v => v.result));
          const file = privateVersions.find(v => v.result.archive_id === body.archive_id);
          assert.ok(file, 'no archive ID guessed');
          return json([{ ...file.result, pdf_base64: file.bytes.toString('base64') }]);
        }
        if (req.method() !== 'GET') {
          extraWrites.push(table);
          return json({ message: 'Fixture disallows mutations' }, 405);
        }
        const objectMatch = url.pathname.match(/^\/storage\/v1\/object\/(info\/)?(.+)$/);
        if (objectMatch) {
          const key = decodeURIComponent(objectMatch[2]);
          const original = bytes.get(key);
          if (!original) return json({ code: 'NoSuchKey', message: 'Fictional missing object' }, 404);
          if (objectMatch[1]) {
            const seen = (infoRequests.get(key) ?? 0) + 1;
            infoRequests.set(key, seen);
            return json({ id: id(9), version: role === 'stale' && seen > 1 ? 'replacement' : 'fixture-v1',
              size: original.length, etag: hash(original), last_modified: '2026-11-10T08:00:00Z' });
          }
          downloads.push(key);
          return route.fulfill({ status: 200, headers: { ...cors, 'content-type': key.endsWith('.png') ? 'image/png' : 'application/pdf' }, body: original });
        }
        const selected = (url.searchParams.get('select') ?? '').split(',');
        if (table === 'profiles' && url.searchParams.has('id')) return visible([who]);
        if (table === 'profiles') return visible([staff, manager]);
        if (table === 'app_config' && req.headers().accept?.includes('vnd.pgrst.object')) return json({});
        reads.push({ table, selected, payment: url.searchParams.get('payment_id') });
        const data = (rows[table] ?? []).filter(record => ['id', 'lead_id', 'agent_key', 'payment_id'].every(key => {
          const eq = url.searchParams.get(key);
          return !eq || !eq.startsWith('eq.') || String(record[key]) === eq.slice(3);
        })).map(record => selected.includes('*') || !selected.length ? record : Object.fromEntries(selected.filter(f => f in record).map(f => [f, record[f]])));
        return visible(data);
      });

      const page = await context.newPage();
      let attemptedDownload = false;
      page.on('download', () => { attemptedDownload = true; });
      await page.goto(`${origin}/dashboard/${role === 'company' ? 'company-leads' : 'pipeline'}/${lead.id}`, { timeout: 90000 });
      await expect(page.getByRole('heading', { name: lead.name, exact: true })).toBeVisible({ timeout: 25000 });
      if (privateMode && ['manager', 'staff', 'company'].includes(role)) {
        await page.getByRole('tab', { name: 'Documents' }).click();
        const save = page.getByRole('button', { name: 'Save original quotation', exact: true });
        if (role !== 'manager') {
          await expect(save).toHaveCount(0);
          assert.deepEqual(saveCalls, []);
        } else {
          await save.click();
          const quoting = page.getByRole('dialog', { name: 'Save original quotation' });
          assert.deepEqual(saveCalls, [], 'merely opening the dialog never saves');
          await quoting.getByRole('button', { name: 'Prepare preview' }).click();
          await expect(quoting.getByRole('img', { name: /Quotation preview page 1 of/ })).toBeVisible({ timeout: 20000 });
          assert.equal(attemptedDownload, false, 'preview does not send a browser download');
          assert.deepEqual(saveCalls, [], 'preview never saves');
          const previewUrl = await quoting.getByRole('link', { name: 'Open the same preview in a new tab' }).getAttribute('href');
          assert.match(previewUrl, /^blob:/);
          const encoded = await page.evaluate(async url => {
            const array = new Uint8Array(await (await fetch(url)).arrayBuffer());
            return Array.from(array);
          }, previewUrl);
          await quoting.getByRole('button', { name: 'Save this exact PDF' }).click();
          await expect(quoting.getByRole('alert')).toContainText('Retry the same draft');
          assert.equal(saveCalls.length, 1);
          assert.ok(Buffer.from(saveCalls[0].pdf_base64, 'base64').equals(Buffer.from(encoded)));
          await quoting.getByRole('button', { name: 'Retry saving this original' }).click();
          await expect(quoting.getByRole('status')).toContainText('Original saved privately as version 1');
          assert.equal(saveCalls.length, 2);
          assert.equal(privateVersions.length, 1, 'same draft after uncertain confirmation is only one version');
          console.log('Fictional quotation archive fixture PDF bytes:', privateVersions[0].bytes.length);
          await quoting.getByRole('button', { name: 'Close', exact: true }).last().click();
        }
      }
      const exportTrigger = page.getByRole('button', { name: 'Export client PDF' });
      if (role === 'identity') await exportTrigger.press('Enter');
      else await exportTrigger.click();
      const dialog = page.getByRole('dialog', { name: 'Export this Pipeline record' });
      const selection = role === 'identity' ? [] : ['KYC details (sensitive)', 'Quotations', 'Contracts of sale', 'Plots and allocations', 'Conversations and service dates', 'Payments and receipts'];
      if (role === 'identity') {
        for (const box of await dialog.getByRole('checkbox').all()) {
          if ((await box.getAttribute('aria-labelledby')) !== 'client-pdf-label-identity') await box.uncheck();
        }
      }
      for (const label of selection) {
        await dialog.getByRole('checkbox', { name: label, exact: true }).check();
      }
      if (role === 'stale') {
        await dialog.getByRole('button', { name: 'Download PDF', exact: true }).click();
        await expect(dialog.getByRole('alert')).toContainText('An archived file or its access changed');
        assert.equal(attemptedDownload, false, 'never permit stale revision to download');
      } else {
        const exported = page.waitForEvent('download', { timeout: 45000 });
        await dialog.getByRole('button', { name: 'Download PDF', exact: true }).click();
        const download = await exported;
        assert.equal(download.suggestedFilename(), 'Palmstead_Pipeline_Client_Dossier.pdf');
        const filename = path.join(tmp, role + '.pdf');
        await download.saveAs(filename);
        const visibleText = execFileSync('pdftotext', ['-layout', filename, '-'], { encoding: 'utf8' });
        assert.match(visibleText, /Client dossier/);
        assert.doesNotMatch(visibleText, /current saved commercial terms|saved document appendix/i);
        assert.match(visibleText, /3 half plots/i);
        if (role === 'identity') {
          assert.doesNotMatch(visibleText, /Government ID numbers are masked|5678|KYC details|Saved document appendix/i);
          assert.equal(infoRequests.size, 0);
        } else {
          assert.match(visibleText, /Government ID numbers are masked/);
          assert.match(visibleText, /5678/);
        }
        assert.doesNotMatch(visibleText, /FIXTURE-GOV-ID|NEVER_EXPORT_TOKEN|VOIDED DO NOT INCLUDE|walk-in\/not-linked|standard-.*\.pdf/);
        if (role !== 'company' && role !== 'identity') assert.match(visibleText, /Fictional conversation for exact client only/);
        if (role === 'staff') {
          assert.match(visibleText, /Only Management can retrieve archived quotation PDFs/);
          assert.doesNotMatch(visibleText, /FICTIONAL QUOTATION ORIGINAL|FICTIONAL APPROVED RECEIPT ORIGINAL/);
        }
        if (role === 'manager') {
          assert.match(visibleText, /No exact receipt archive found for this payment/);
          assert.match(visibleText, /Access unavailable/);
          assert.match(visibleText, /separate payment proof unavailable/i);
          const pages = visibleText.split('');
          function containing(text) { const found = pages.findIndex(page => text === 'PRIVATE_QUOTATION' ? page.includes('02 QUOTATION') : page.includes(text)); assert.ok(found >= 0, text); return found; }
          const ordered = [
            'Fictional Dossier Lead', privateMode ? 'PRIVATE_QUOTATION' : 'FICTIONAL QUOTATION ORIGINAL', 'FICTIONAL CONTRACT ORIGINAL PAGE 1',
            'FICTIONAL CONTRACT ORIGINAL PAGE 2', 'Verified register extract', 'Saved authorization scan',
            'FICTIONAL APPROVED RECEIPT ORIGINAL', 'FICTIONAL RECEIPT SAVED SECOND VERSION', 'FICTIONAL LATEST PAYMENT RECEIPT',
            'Fictional conversation for exact client only.',
          ].map(containing);
          assert.ok(ordered.every((page,i) => !i || page > ordered[i-1]), `inline source order: ${ordered}`);
          assert.match(pages[ordered[4]], /Approved plot\s+TEST-102/);
          assert.match(pages[ordered[6]], /Receipt RCT-000001/);
          assert.match(pages[ordered[8]], /Receipt RCT-000005/);
        }
        if (role === 'company') assert.match(visibleText, /No exact quotation archive found/);
        const out = path.join(tmp, role);
        fs.mkdirSync(out);
        if (role !== 'identity') execFileSync('pdfdetach', ['-saveall', '-o', out, filename]);
        const originals = fs.readdirSync(out).map(name => hash(fs.readFileSync(path.join(out, name)))).sort();
        const expectedKeys = [...bytes.keys()].filter(key => scenario.expected.some(part => key.endsWith(part)));
        assert.deepEqual(originals, [...expectedKeys.map(key => hash(bytes.get(key))), ...privateVersions.map(v => v.result.content_sha256)].sort());
        assert.deepEqual(downloads.sort(), [...expectedKeys].sort(), 'exact authorized archive objects only');
        for (const key of expectedKeys) for (const label of assets.get(key) ?? []) assert.ok(visibleText.includes(label), label);
        assert.ok(reads.filter(r => ['quotation_share_links', 'receipt_share_links'].includes(r.table))
          .every(r => !r.selected.includes('token') && !r.selected.includes('*')));
        if (role === 'staff') assert.ok(!reads.some(r => ['quotation_share_links', 'receipt_share_links'].includes(r.table)));
        assert.ok(!reads.some(r => r.payment === 'eq.' + pending.id));
        assert.ok(!downloads.some(key => key.includes('payment-proofs') || key.includes(id(365))), 'no payment-proof bypass or unverified plot scan');
        assert.doesNotMatch(visibleText, /upload-record\.pdf/);
        if (process.env.PALMSTEAD_DOSSIER_OUTPUT) {
          const label = `Palmstead-Fictional-Client-Dossier-${role}.pdf`;
          fs.copyFileSync(filename, path.join(process.env.PALMSTEAD_DOSSIER_OUTPUT, label));
        }
      }
      if (privateMode) {
        if (role === 'manager') assert.ok(!reads.some(r => r.table === 'quotation_share_links'), 'pilot original is not replaced by legacy storage');
        assert.deepEqual(extraWrites, [], 'new preview/save/dossier never writes to Vault, SMS, or any other service');
        if (role === 'manager') assert.deepEqual(privateReads, [
          'list_pipeline_quotation_versions', 'private-quotation-original', 'list_pipeline_quotation_versions',
        ]);
        if (role === 'staff') assert.deepEqual(privateReads, []);
      }
      console.log('PASS PDF', role, 'exact scope, protected archives and download verification');
      await context.close();
    }
  } finally {
    await browser.close();
    fs.rmSync(tmp, { force: true, recursive: true });
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
