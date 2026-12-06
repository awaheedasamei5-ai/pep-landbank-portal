import type { SupabaseClient } from '@supabase/supabase-js';

// Requires explicitly opted-in build AND the separately reviewed private server API.
export const privateQuotationArchiveEnabled = process.env.NEXT_PUBLIC_PRIVATE_QUOTATION_ARCHIVE === 'true';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_VERSIONS = 50;

export type QuotationArchiveDraft = Readonly<{
  leadId: string;
  actorId: string;
  expectedOwner: string;
  leadVersion: number;
  requestId: string;
  exactPdf: Blob;
  sha256: string;
}>;

/** Explicit server rejections require reopening/checking the record, not retry. */
export class QuotationArchiveSaveRejected extends Error {}

export type QuotationArchiveVersion = Readonly<{
  archiveId: string;
  leadId: string;
  version: number;
  archivedAt: string;
  leadVersion: number;
  sha256: string;
  byteLength: number;
}>;

function object(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Archive record could not be verified.');
  return raw as Record<string, unknown>;
}

function whole(raw: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER) {
  const number = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) throw new Error('Archive version is invalid.');
  return number;
}

function metadata(raw: unknown, leadId: string): QuotationArchiveVersion {
  const row = object(raw);
  if (row.lead_id !== leadId || typeof row.archive_id !== 'string' || !UUID.test(row.archive_id)
    || typeof row.archived_at !== 'string' || !Number.isFinite(Date.parse(row.archived_at))
    || typeof row.content_sha256 !== 'string' || !SHA256.test(row.content_sha256)) {
    throw new Error('Archive record could not be verified for this lead.');
  }
  return Object.freeze({
    archiveId: row.archive_id, leadId, archivedAt: row.archived_at, sha256: row.content_sha256,
    version: whole(row.version_no, 1, MAX_VERSIONS), leadVersion: whole(row.source_lead_version, 0),
    byteLength: whole(row.byte_length, 8, MAX_BYTES),
  });
}

function oneRow(data: unknown) {
  if (!Array.isArray(data) || data.length !== 1) throw new Error('The archive operation did not return one verified record.');
  return data[0];
}

async function sha256(data: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
    byte => byte.toString(16).padStart(2, '0')).join('');
}

function encode(data: Uint8Array) {
  let binary = '';
  for (let i = 0; i < data.byteLength; i += 0x4000) binary += String.fromCharCode(...data.subarray(i, i + 0x4000));
  return btoa(binary);
}

function pdfHeader(data: Uint8Array) {
  return data.byteLength >= 8 && data.byteLength <= MAX_BYTES && new TextDecoder().decode(data.subarray(0, 5)) === '%PDF-';
}

function assertExactLeadId(leadId: string) {
  if (!UUID.test(leadId)) throw new Error('Open an exact saved Pipeline lead before working with quotation archives.');
}

/** Prepares a stable local draft only. Neither generation nor preview saves
 * an archived edition. Hold the same draft after uncertain responses to retry. */
export async function prepareQuotationArchiveDraft(input: {
  leadId: string; actorId: string; expectedOwner: string; savedLeadVersion: number | null | undefined; generated: Blob;
}): Promise<QuotationArchiveDraft> {
  assertExactLeadId(input.leadId);
  if (!UUID.test(input.actorId) || !input.expectedOwner.trim() || !Number.isSafeInteger(input.savedLeadVersion)
    || Number(input.savedLeadVersion) < 0) {
    throw new Error('Reopen the client’s saved record before preparing an original.');
  }
  if (input.generated.size > MAX_BYTES) throw new Error('The generated quotation exceeds the 2 MB archive limit.');
  const data = new Uint8Array(await input.generated.arrayBuffer());
  if (!pdfHeader(data)) throw new Error('The generated quotation could not be verified as a PDF.');
  return Object.freeze({
    leadId: input.leadId, actorId: input.actorId, expectedOwner: input.expectedOwner, leadVersion: Number(input.savedLeadVersion),
    requestId: crypto.randomUUID(), exactPdf: input.generated, sha256: await sha256(data),
  });
}

/** Intentionally separate from Download/Reprint. Call only after an explicit
 * Save original confirmation; does not notify the client or create a share link. */
export async function savePreparedQuotationOriginal(db: SupabaseClient, draft: QuotationArchiveDraft): Promise<QuotationArchiveVersion> {
  assertExactLeadId(draft.leadId);
  const bytes = new Uint8Array(await draft.exactPdf.arrayBuffer());
  if (!pdfHeader(bytes) || await sha256(bytes) !== draft.sha256) {
    throw new QuotationArchiveSaveRejected('The draft bytes changed. Reopen the current quotation.');
  }
  const { data, error } = await db.functions.invoke('private-quotation-original', { body: {
    operation: 'save',
    lead_id: draft.leadId, actor_id: draft.actorId, expected_owner: draft.expectedOwner, source_lead_version: draft.leadVersion,
    request_id: draft.requestId, pdf_base64: encode(bytes), sha256: draft.sha256,
  } });
  if (error) {
    const status = error.context?.status;
    if (status === 403) throw new QuotationArchiveSaveRejected('The active account cannot save a quotation original for this client.');
    if (status === 409) throw new QuotationArchiveSaveRejected('The private quotation archive is at its initial storage limit. No new original was saved. Ask Management to review archive capacity.');
    if (status === 422) throw new QuotationArchiveSaveRejected('This quotation version could not be saved. Close this preview, refresh the client record and check the quotation again.');
    throw new Error('Saving the original could not be confirmed. Retry the same draft to avoid recording a second edition.');
  }
  const saved = metadata(oneRow(data), draft.leadId);
  if (saved.sha256 !== draft.sha256 || saved.byteLength !== bytes.byteLength || saved.leadVersion !== draft.leadVersion) {
    throw new Error('Saving the original could not be confirmed for these bytes. Retry the same draft.');
  }
  return saved;
}

/** Exact, role-scoped metadata only, suitable for a dossier manifest. */
export async function canUsePrivateQuotationPilot(db: SupabaseClient, leadId: string, signal: AbortSignal) {
  assertExactLeadId(leadId);
  signal.throwIfAborted();
  const { data, error } = await db.rpc('can_use_pipeline_quotation_pilot', { p_lead_id: leadId }).abortSignal(signal);
  signal.throwIfAborted();
  if (error || typeof data !== 'boolean') throw new Error('Could not verify quotation pilot access.');
  return data;
}

export async function listArchivedLeadQuotations(db: SupabaseClient, leadId: string, signal: AbortSignal) {
  assertExactLeadId(leadId);
  signal.throwIfAborted();
  const { data, error } = await db.rpc('list_pipeline_quotation_versions', { p_lead_id: leadId }).abortSignal(signal);
  signal.throwIfAborted();
  if (error || !Array.isArray(data) || data.length > MAX_VERSIONS) throw new Error('Quotation archive could not be checked.');
  const versions = data.map(item => metadata(item, leadId));
  const ids = new Set<string>();
  let previous = 0;
  for (const row of versions) {
    if (ids.has(row.archiveId) || row.version <= previous) throw new Error('Quotation archive returned conflicting versions.');
    ids.add(row.archiveId);
    previous = row.version;
  }
  return versions;
}

/** A read-only reprint returns the immutable original and never saves again. */
export async function readArchivedLeadQuotation(db: SupabaseClient, entry: QuotationArchiveVersion, signal: AbortSignal) {
  assertExactLeadId(entry.leadId);
  if (!UUID.test(entry.archiveId)) throw new Error('Select an exact archived quotation version.');
  signal.throwIfAborted();
  // Both IDs are scoped by the authoritative manifest. The authenticated
  // verifier checks committed lineage and never grants direct bucket access
  // (which could also enable persistent signed URLs).
  const { data, error } = await db.functions.invoke('private-quotation-original', { signal, body: {
    operation: 'read', lead_id: entry.leadId, archive_id: entry.archiveId,
  } });
  signal.throwIfAborted();
  if (error) throw new Error('This archived quotation version could not be opened by the active account.');
  const row = object(oneRow(data));
  const result = metadata(row, entry.leadId);
  if (result.archiveId !== entry.archiveId || result.sha256 !== entry.sha256 || result.version !== entry.version ||
    result.leadVersion !== entry.leadVersion || result.archivedAt !== entry.archivedAt || result.byteLength !== entry.byteLength ||
    typeof row.pdf_base64 !== 'string' || row.pdf_base64.length !== Math.ceil(result.byteLength / 3) * 4) {
    throw new Error('The archived quotation did not match its exact version record.');
  }
  const bytes = Uint8Array.from(atob(row.pdf_base64), ch => ch.charCodeAt(0));
  if (!pdfHeader(bytes) || bytes.length !== result.byteLength || await sha256(bytes) !== entry.sha256) {
    throw new Error('The archived quotation file could not be verified.');
  }
  signal.throwIfAborted();
  return { bytes, filename: `Quotation-version-${entry.version}.pdf`, version: entry };
}
