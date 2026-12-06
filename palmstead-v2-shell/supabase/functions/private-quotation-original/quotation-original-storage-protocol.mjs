/** Trusted service protocol (no secrets used by local tests). */
export const bucket = 'pipeline-quotation-originals';
export const maxBytes = 2 * 1024 * 1024;
export const maxRequest = Math.ceil(maxBytes / 3) * 4 + 2048;
const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex = /^[a-f0-9]{64}$/;
export class StorageSaveFailure extends Error {
  constructor(status) { super('Quotation archive could not be confirmed'); this.status = status; }
}

export async function readBounded(stream, limit, signal) {
  if (!stream) throw new StorageSaveFailure(503);
  const result = new Uint8Array(limit);
  let used = 0;
  const reader = stream.getReader();
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      if (used + value.byteLength > limit) throw new StorageSaveFailure(422);
      result.set(value, used);
      used += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return result.subarray(0, used);
}

function isPdf(bytes) {
  return bytes.length >= 8 && new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-';
}
async function sha(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    value => value.toString(16).padStart(2, '0')).join('');
}

export async function saveVerifiedQuotation(payload, actor, transport, signal) {
  const {
    lead_id: lead, actor_id: expectedActor, expected_owner: owner, source_lead_version: version,
    request_id: request, sha256: expectedHash, pdf_base64: encoded,
  } = payload ?? {};
  if (typeof actor !== 'string' || !id.test(actor) || actor !== expectedActor) throw new StorageSaveFailure(403);
  if (typeof lead !== 'string' || !id.test(lead) || typeof owner !== 'string' || owner.trim().length < 1 || owner.length > 160
      || !Number.isSafeInteger(version) || version < 0 || typeof request !== 'string' || !id.test(request)
      || typeof expectedHash !== 'string' || !hex.test(expectedHash)
      || typeof encoded !== 'string' || encoded.length < 12 || encoded.length > Math.ceil(maxBytes / 3) * 4) throw new StorageSaveFailure(422);
  let bytes;
  try { bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0)); }
  catch { throw new StorageSaveFailure(422); }
  if (!isPdf(bytes) || bytes.length > maxBytes || await sha(bytes) !== expectedHash) throw new StorageSaveFailure(422);

  // Reserve independently checks active Management and exact live revision for the Auth-verified actor.
  const reservations = await transport.reserve({
    p_lead_id: lead, p_expected_actor_id: actor, p_expected_owner: owner, p_source_lead_version: version,
    p_request_id: request, p_content_sha256: expectedHash, p_byte_length: bytes.length,
  });
  const archive = reservations.length === 1 ? reservations[0].archive_id : null;
  if (typeof archive !== 'string' || !id.test(archive)) throw new StorageSaveFailure(503);
  const path = `${lead}/${archive}.pdf`; // No external candidate path is ever accepted.
  signal?.throwIfAborted();

  // One immutable write attempt and one fresh read per explicit caller action.
  // If upload lost its response or conflicts with an earlier success, only
  // exact durable bytes can make this retry succeed. Never overwrite.
  await transport.insertOnly(path, bytes).catch(() => undefined);
  const actual = await readBounded(await transport.freshRead(path), bytes.length, signal);
  const actualHash = await sha(actual);
  if (actual.length !== bytes.length || !isPdf(actual) || actualHash !== expectedHash) throw new StorageSaveFailure(422);
  signal?.throwIfAborted();
  const results = await transport.commit({
    p_lead_id: lead, p_archive_id: archive, p_actor_id: actor, p_request_id: request,
    p_readback_sha256: actualHash, p_readback_bytes: actual.length,
  });
  if (results.length !== 1 || results[0].archive_id !== archive || results[0].lead_id !== lead
    || results[0].content_sha256 !== actualHash || results[0].byte_length !== actual.length
    || String(results[0].source_lead_version) !== String(version)) throw new StorageSaveFailure(503);
  return results;
}


export async function readVerifiedQuotation(payload, actor, transport, signal) {
  const { lead_id: lead, archive_id: archive } = payload ?? {};
  if (typeof actor !== 'string' || !id.test(actor)) throw new StorageSaveFailure(403);
  if (typeof lead !== 'string' || !id.test(lead) || typeof archive !== 'string' || !id.test(archive)) throw new StorageSaveFailure(422);
  const args = { p_lead_id: lead, p_archive_id: archive, p_actor_id: actor };
  const [entry, ...extra] = await transport.lookup(args);
  if (!entry || extra.length || entry.lead_id !== lead || entry.archive_id !== archive
    || typeof entry.storage_object_id !== 'string' || !id.test(entry.storage_object_id)
    || !Number.isInteger(entry.byte_length) || entry.byte_length < 8 || entry.byte_length > maxBytes
    || typeof entry.content_sha256 !== 'string' || !hex.test(entry.content_sha256)) throw new StorageSaveFailure(503);
  const data = await readBounded(await transport.freshRead(`${lead}/${archive}.pdf`), entry.byte_length, signal);
  if (!isPdf(data) || data.length !== entry.byte_length || await sha(data) !== entry.content_sha256) throw new StorageSaveFailure(422);
  // Recheck role, exact lineage and the Storage object identity before serving.
  const final = await transport.lookup(args);
  if (final.length !== 1 || Object.keys(entry).some(key => entry[key] !== final[0][key])) throw new StorageSaveFailure(503);
  signal?.throwIfAborted();
  let binary = '';
  for (let i = 0; i < data.length; i += 0x4000) binary += String.fromCharCode(...data.subarray(i, i + 0x4000));
  const { storage_object_id: _privateObjectId, ...release } = entry;
  return [{ ...release, pdf_base64: btoa(binary) }];
}
