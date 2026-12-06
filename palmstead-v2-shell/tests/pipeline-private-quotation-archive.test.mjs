import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  savePreparedQuotationOriginal, listArchivedLeadQuotations, prepareQuotationArchiveDraft, readArchivedLeadQuotation,
} from '../src/webnext/features/quotation/lib/privateQuotationArchive.ts';

const id = n => 'bb8800bb-1000-4b00-8000-' + String(n).padStart(12, '0');
const actor = id(1);
const lead = id(2);
const archive = id(3);
const signal = () => new AbortController().signal;

async function generatedPdf(label) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage().drawText(label, { font, x: 40, y: 500 });
  return new Blob([new Uint8Array(await doc.save())], { type: 'application/pdf' });
}
const generated = await generatedPdf('Fictional renderer result');
const draft = await prepareQuotationArchiveDraft({ leadId: lead, actorId: actor, expectedOwner: 'fixture-own', savedLeadVersion: 7, generated });
const data = {
  archive_id: archive, lead_id: lead, source_lead_version: 7, content_sha256: draft.sha256,
  byte_length: generated.size, version_no: 1, archived_at: '2026-12-06T08:40:00Z',
};
const pdfBase64 = Buffer.from(await generated.arrayBuffer()).toString('base64');
const dbReply = list => ({
  rpc: () => ({ abortSignal: async () => ({ data: list, error: null }) }),
  functions: { invoke: async () => ({ data: list, error: null }) },
});

test('a prepare creates a stable immutable PDF draft, not an archived issue', async () => {
  assert.equal(draft.exactPdf, generated);
  assert.equal(draft.leadId, lead);
  assert.equal(draft.actorId, actor);
  assert.ok(Object.isFrozen(draft));
  assert.ok(draft.requestId);
  await assert.rejects(() => prepareQuotationArchiveDraft({
    leadId: 'Fictional Customer', actorId: actor, expectedOwner: 'fixture-own', savedLeadVersion: 7, generated,
  }), /exact saved Pipeline lead/);
  await assert.rejects(() => prepareQuotationArchiveDraft({
    leadId: lead, actorId: actor, expectedOwner: 'fixture-own', savedLeadVersion: null, generated,
  }), /saved record/);
});

test('uncertain confirmation can retry with identical immutable request ID and bytes; no sharing side effects', async () => {
  const calls = [];
  const db = { functions: { invoke: async (name, args) => {
    calls.push([name, args]);
    return calls.length === 1 ? { data: null, error: { context: { status: 503 } } } : { data: [data], error: null };
  } } };
  await assert.rejects(() => savePreparedQuotationOriginal(db, draft), /Retry the same draft/);
  const saved = await savePreparedQuotationOriginal(db, draft);
  assert.equal(saved.archiveId, archive);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0][0], 'private-quotation-original');
  assert.deepEqual(calls[0][1], { body: {
    operation: 'save', lead_id: lead, actor_id: actor, expected_owner: 'fixture-own', source_lead_version: 7,
    request_id: draft.requestId, pdf_base64: pdfBase64, sha256: draft.sha256,
  } });
});

test('archive listing and read verify exact lead, version, and recovered bytes; reprint is read-only', async () => {
  const calls = [];
  const db = { rpc: (name, args) => {
    calls.push([name, args]);
    return { abortSignal: async () => ({ data: [data], error: null }) };
  }, functions: { invoke: async (name, args) => {
    calls.push([name, args.body]);
    return { data: [{ ...data, pdf_base64: pdfBase64 }], error: null };
  } } };
  const [entry] = await listArchivedLeadQuotations(db, lead, signal());
  const loaded = await readArchivedLeadQuotation(db, entry, signal());
  assert.deepEqual(Buffer.from(loaded.bytes), Buffer.from(await generated.arrayBuffer()));
  assert.deepEqual(calls, [
    ['list_pipeline_quotation_versions', { p_lead_id: lead }],
    ['private-quotation-original', { operation: 'read', lead_id: lead, archive_id: archive }],
  ]);
  await assert.rejects(() => listArchivedLeadQuotations(dbReply([{ ...data, lead_id: id(99) }]), lead, signal()), /verified/);
  await assert.rejects(() => listArchivedLeadQuotations(dbReply([data, data]), lead, signal()), /conflicting versions/);
  await assert.rejects(() => readArchivedLeadQuotation(dbReply([{ ...data, archive_id: id(99), pdf_base64: pdfBase64 }]), entry, signal()), /exact version/);
  const wrong = Buffer.from(pdfBase64, 'base64');
  wrong[30] ^= 1;
  await assert.rejects(() => readArchivedLeadQuotation(dbReply([{ ...data, pdf_base64: wrong.toString('base64') }]), entry, signal()), /file could not be verified/);
});
