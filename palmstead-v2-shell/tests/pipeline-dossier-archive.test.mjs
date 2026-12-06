import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DossierArchiveError, exactArchiveObject, readDossierArchives } from '../src/webnext/features/pipeline/lib/clientDossierArchive.ts';

const id = n => 'cd102010-1234-4abc-8010-' + String(n).padStart(12, '0');
const lead = id(10);
const payment = id(11);
const version = id(12);
const contract = { kind: 'contract', parentId: lead, path: `${lead}/standard-${id(13)}.pdf`, identifier: id(14) };
const quote = { kind: 'quotation', parentId: lead, path: `${lead}/Quotation_Fictional_2026-12-06.pdf-1796515200000.pdf`, identifier: id(15) };
const receipt = { kind: 'receipt', parentId: payment, path: `${payment}/receipt-RCT-111111.pdf`, identifier: 'RCT-111111', receiptNumber: 'RCT-111111' };
const bytes = new TextEncoder().encode('%PDF-1.4\nFictional archive');
const signal = () => new AbortController().signal;

test('source object selection verifies exact immutable parent and valid generator pattern', () => {
  assert.deepEqual(exactArchiveObject(contract), { bucket: 'contract-pdfs', path: contract.path });
  assert.equal(exactArchiveObject({ ...contract, parentId: id(999) }), null);
  assert.equal(exactArchiveObject({ ...contract, path: `walk-in/fiction/${id(14)}.pdf` }), null);
  assert.equal(exactArchiveObject({ ...contract, path: `${lead}/../document.pdf` }), null);
  const templated = { ...contract, templateVersionId: version, path: `${lead}/${version}-1796515200000.pdf` };
  assert.ok(exactArchiveObject(templated));
  assert.equal(exactArchiveObject({ ...templated, templateVersionId: id(555) }), null);
  assert.deepEqual(exactArchiveObject(quote), { bucket: 'quotation-pdfs', path: quote.path });
  assert.equal(exactArchiveObject({ ...quote, path: quote.path.replace('Fictional', '%2Fother') }), null);
  assert.deepEqual(exactArchiveObject(receipt), { bucket: 'payment-receipts', path: receipt.path });
  assert.equal(exactArchiveObject({ ...receipt, receiptNumber: 'RCT-000001' }), null);
  assert.ok(exactArchiveObject({ ...receipt, path: `${payment}/receipt-1796515200000.pdf` }));
});

test('read carries exact bytes; stale object and lost storage eligibility block download', async () => {
  let current = 'v1';
  const requests = [];
  const client = { storage: { from: bucket => ({
    info: async path => {
      requests.push({ action: 'info', bucket, path });
      return { data: { version: current, size: bytes.length }, error: null };
    },
    download: (path, options, fetchOptions) => {
      requests.push({ action: 'get', bucket, path, options, fetchOptions });
      return { asStream: async () => ({ data: new Blob([bytes]).stream(), error: null }) };
    },
  }) } };
  const out = await readDossierArchives(client, [contract], signal());
  assert.equal(out.results[0].kind, 'included');
  assert.deepEqual(out.results[0].file.bytes, bytes);
  assert.match(out.results[0].file.filename, /^Contract-of-sale-001\.pdf$/);
  assert.equal(requests[1].fetchOptions.cache, 'no-store');
  assert.ok(requests[1].options.cacheNonce);
  await out.verify();
  current = 'v2';
  await assert.rejects(out.verify, /file or its access changed/);
  assert.equal(requests.every(req => req.bucket === 'contract-pdfs' && req.path === contract.path), true);
});

test('missing visibility differs from missing linkage; no query on duplicate or suspect reference', async () => {
  const requests = [];
  const client = { storage: { from: bucket => ({
    info: async path => {
      requests.push({ bucket, path });
      return { data: null, error: { status: 400, code: 'NoSuchKey' } };
    },
    download: () => { throw Error('should not download'); },
  }) } };
  const distinct = await readDossierArchives(client, [quote, { ...quote, path: 'walk-in/Quotation.pdf' }], signal());
  assert.equal(requests.length, 1);
  assert.match(distinct.results[0].explanation, /could not be opened/);
  assert.match(distinct.results[1].explanation, /could not be verified for this record/);
  await assert.rejects(() => readDossierArchives(client, [receipt, receipt], signal()), DossierArchiveError);
  assert.equal(requests.length, 1);
});

test('saved allocation image requires exact request and recorded uploader, preserves bytes and verifies revision', async () => {
  const parentId = id(72);
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64'));
  const candidate = { kind: 'allocationProof', parentId, path: `fixture-manager/${parentId}.png`, archiveOwnerKey: 'fixture-manager', identifier: parentId };
  assert.deepEqual(exactArchiveObject(candidate), { bucket: 'allocation-auth-docs', path: candidate.path });
  assert.equal(exactArchiveObject({ ...candidate, parentId: id(73) }), null);
  assert.equal(exactArchiveObject({ ...candidate, archiveOwnerKey: 'fixture-other' }), null);
  assert.equal(exactArchiveObject({ ...candidate, path: `fixture-manager/${parentId}.heic` }), null);
  let current = 'v1';
  let response = png;
  const client = { storage: { from: bucket => {
    assert.equal(bucket, 'allocation-auth-docs');
    return {
      info: async path => {
        assert.equal(path, candidate.path);
        return { data: { version: current, size: response.length }, error: null };
      },
      download: () => ({ asStream: async () => ({ data: new Blob([response]).stream(), error: null }) }),
    };
  } } };
  const archive = await readDossierArchives(client, [candidate], signal());
  assert.equal(archive.results[0].file.mediaType, 'image/png');
  assert.match(archive.results[0].file.filename, /\.png$/);
  assert.deepEqual(archive.results[0].file.bytes, png);
  await archive.verify();
  current = 'v2';
  await assert.rejects(archive.verify, /file or its access changed/);
  response = png.slice();
  new DataView(response.buffer).setUint32(16, 50000);
  const unsafe = await readDossierArchives(client, [candidate], signal());
  assert.equal(unsafe.results[0].kind, 'unavailable');
  response = bytes;
  const wrongType = await readDossierArchives(client, [candidate], signal());
  assert.equal(wrongType.results[0].kind, 'unavailable');
});

test('an explicitly inaccessible archived object is distinguished from a transport failure', async () => {
  let error = { status: 400, statusCode: '404' };
  const client = { storage: { from: () => ({
    info: async () => ({ data: null, error }),
    download: () => { throw Error('should not download'); },
  }) } };
  const unavailable = await readDossierArchives(client, [contract], signal());
  assert.match(unavailable.results[0].explanation, /could not be opened/);
  error = { status: 503, statusCode: '503' };
  await assert.rejects(readDossierArchives(client, [contract], signal()), DossierArchiveError);
});
