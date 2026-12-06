import type { SupabaseClient } from '@supabase/supabase-js';

export type ArchiveKind = 'contract' | 'quotation' | 'receipt' | 'allocationProof';
export type DossierOriginalMedia = 'application/pdf' | 'image/jpeg' | 'image/png';
type Bucket = 'contract-pdfs' | 'quotation-pdfs' | 'payment-receipts' | 'allocation-auth-docs';
export type DossierOriginal = { kind: ArchiveKind; filename: string; bytes: Uint8Array; mediaType: DossierOriginalMedia; identifier: string; recordedAt?: string };
export type ArchiveCandidate = { kind: ArchiveKind; parentId: string; path: unknown; identifier: string; recordedAt?: string; templateVersionId?: unknown; receiptNumber?: string; archiveOwnerKey?: unknown };
export type ArchiveResult =
  | { kind: 'included'; file: DossierOriginal }
  | { kind: 'unavailable'; explanation: string };

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_DOSSIER_BYTES = 24 * 1024 * 1024;
const MAX_FILES = 40;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const uuid = new RegExp(`^${UUID}$`, 'i');
const standardContract = new RegExp(`^standard-${UUID}\\.pdf$`, 'i');
const archiveBucket: Record<ArchiveKind, Bucket> = {
  contract: 'contract-pdfs', quotation: 'quotation-pdfs', receipt: 'payment-receipts', allocationProof: 'allocation-auth-docs',
};

export const ARCHIVE_LABEL: Record<ArchiveKind, string> = {
  contract: 'Contract of sale', quotation: 'Quotation', receipt: 'Payment receipt', allocationProof: 'Allocation authorization photo',
};

/** Only the exact registered parent folder and a known issuer filename can be requested. */
export function exactArchiveObject(candidate: ArchiveCandidate): { bucket: Bucket; path: string } | null {
  if (!uuid.test(candidate.parentId) || typeof candidate.path !== 'string') return null;
  const [parent, filename, ...extra] = candidate.path.split('/');
  if (!filename || extra.length || filename.length > 200) return null;
  if (candidate.kind === 'allocationProof') {
    const owner = candidate.archiveOwnerKey;
    if (typeof owner !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(owner) || parent !== owner
        || !filename.startsWith(candidate.parentId + '.')
        || !/^(jpg|jpeg|png)$/i.test(filename.slice(candidate.parentId.length + 1))) return null;
    return { bucket: archiveBucket[candidate.kind], path: candidate.path };
  }
  if (parent !== candidate.parentId) return null;
  let valid = false;
  switch (candidate.kind) {
    case 'contract': {
      const version = candidate.templateVersionId;
      valid = version == null
        ? standardContract.test(filename)
        : typeof version === 'string' && uuid.test(version) && filename.startsWith(`${version}-`)
          && /^\d{13}\.pdf$/.test(filename.slice(version.length + 1));
      break;
    }
    case 'quotation':
      valid = /^Quotation_[\p{L}\p{N}_.()'’&+, -]+\.pdf-\d{13}\.pdf$/u.test(filename);
      break;
    case 'receipt': {
      const number = candidate.receiptNumber;
      valid = /^receipt-\d{13}\.pdf$/.test(filename) || (
        !!number && /^RCT-\d{1,14}$/.test(number) && filename === `receipt-${number}.pdf`
      );
      break;
    }
  }
  return valid ? { bucket: archiveBucket[candidate.kind], path: candidate.path } : null;
}

const safeRasterSize = (width: number, height: number) =>
  width > 0 && height > 0 && width <= 9000 && height <= 9000 && width * height <= 30_000_000;

function jpegDimensions(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let i = 2;
  while (i + 3 < bytes.length && bytes[i] === 0xff) {
    while (i < bytes.length && bytes[i] === 0xff) i++;
    const marker = bytes[i++];
    if (marker === 0xd9 || marker === 0xda || i + 1 >= bytes.length) break;
    const length = (bytes[i] << 8) | bytes[i + 1];
    if (length < 2 || i + length > bytes.length) break;
    if ([0xc0, 0xc1, 0xc2, 0xc3].includes(marker) && length >= 8) {
      const height = (bytes[i + 3] << 8) | bytes[i + 4];
      const width = (bytes[i + 5] << 8) | bytes[i + 6];
      return safeRasterSize(width, height);
    }
    i += length;
  }
  return false;
}

export function dossierMediaType(candidate: ArchiveCandidate, bytes: Uint8Array): DossierOriginalMedia | null {
  if (candidate.kind !== 'allocationProof') {
    return new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-' ? 'application/pdf' : null;
  }
  const name = String(candidate.path);
  if (/\.png$/i.test(name)) {
    const signature = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82];
    if (bytes.length < 33 || !signature.every((value, i) => bytes[i] === value)) return null;
    const png = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return safeRasterSize(png.getUint32(16), png.getUint32(20)) ? 'image/png' : null;
  }
  return /\.jpe?g$/i.test(name) && jpegDimensions(bytes) ? 'image/jpeg' : null;
}

function unavailable(explanation: string): ArchiveResult { return { kind: 'unavailable', explanation }; }

function isDenied(error: unknown) {
  if (typeof error !== 'object' || error === null) return false;
  return ('status' in error && [401, 403, 404].includes(Number(error.status))) ||
    ('statusCode' in error && [401, 403, 404].includes(Number(error.statusCode))) ||
    ('code' in error && ['AccessDenied', 'NoSuchKey', 'ObjectNotFound'].includes(String(error.code)));
}

function revision(data: { version?: string; etag?: string; lastModified?: string; updatedAt?: string; size?: number }) {
  const modified = data.lastModified ?? data.updatedAt;
  if (!data.version && !data.etag && !modified) return null;
  return JSON.stringify([data.version ?? '', data.etag ?? '', modified ?? '', data.size ?? null]);
}

export class DossierArchiveError extends Error {}

/** Download through the current account with no sharing link or privileged client.
 * Take a stable snapshot of the saved object, not a reconstruction of issuance. */
export async function readDossierArchives(
  db: SupabaseClient,
  candidates: ArchiveCandidate[],
  signal: AbortSignal,
): Promise<{ results: ArchiveResult[]; verify: () => Promise<void> }> {
  const objects = candidates.map(exactArchiveObject);
  const references = new Set<string>();
  for (const object of objects) {
    if (!object) continue;
    const key = `${object.bucket}:${object.path}`;
    if (references.has(key)) throw new DossierArchiveError('Two document records point to the same archived file. No PDF was saved.');
    references.add(key);
  }
  if (references.size > MAX_FILES) {
    throw new DossierArchiveError(`This selection contains more than ${MAX_FILES} archived files. Choose fewer sections and try again.`);
  }
  const results: ArchiveResult[] = [];
  const included: Array<{ bucket: Bucket; path: string; version: string }> = [];
  let totalBytes = 0;
  for (const [i, candidate] of candidates.entries()) {
    signal.throwIfAborted();
    const object = objects[i];
    if (!object) {
      results.push(unavailable('The saved file reference could not be verified for this record.'));
      continue;
    }
    const storage = db.storage.from(object.bucket);
    const before = await storage.info(object.path);
    signal.throwIfAborted();
    if (before.error || !before.data) {
      if (isDenied(before.error)) {
        results.push(unavailable('The archived file could not be opened by this account.'));
        continue;
      }
      throw new DossierArchiveError('An archived file could not be checked. No PDF was saved. Try again.');
    }
    const version = revision(before.data);
    if (!version) {
      results.push(unavailable('The saved file version could not be checked.'));
      continue;
    }
    if ((before.data.size ?? 0) > Math.min(MAX_FILE_BYTES, MAX_DOSSIER_BYTES - totalBytes)) {
      throw new DossierArchiveError('Archived files exceed this export’s size limit. No PDF was saved. Choose fewer sections.');
    }

    // Fresh CDN path as well as bypassing the browser cache. Never mint a
    // sharing URL that could outlast the signed-in account's access.
    const { data: stream, error } = await storage.download(
      object.path, { cacheNonce: crypto.randomUUID() }, { signal, cache: 'no-store' },
    ).asStream();
    if (error || !stream) {
      if (isDenied(error)) {
        results.push(unavailable('The archived file could not be opened by this account.'));
        continue;
      }
      throw new DossierArchiveError('An archived file could not be downloaded. No PDF was saved. Try again.');
    }
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let bytesRead = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const chunk = await reader.read();
        if (chunk.done) break;
        bytesRead += chunk.value.byteLength;
        if (bytesRead > MAX_FILE_BYTES || totalBytes + bytesRead > MAX_DOSSIER_BYTES) {
          throw new DossierArchiveError('Archived files exceed this export’s size limit. No PDF was saved. Choose fewer sections.');
        }
        chunks.push(chunk.value);
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (before.data.size !== undefined && before.data.size !== bytesRead) {
      throw new DossierArchiveError('An archived file changed during the export. No PDF was saved. Try again.');
    }
    const bytes = new Uint8Array(bytesRead);
    let cursor = 0;
    for (const chunk of chunks) { bytes.set(chunk, cursor); cursor += chunk.byteLength; }
    const mediaType = dossierMediaType(candidate, bytes);
    if (!mediaType) {
      results.push(unavailable(candidate.kind === 'allocationProof'
        ? 'The saved authorization photo is not a supported readable JPEG or PNG.'
        : 'The saved file is not a readable PDF.'));
      continue;
    }
    totalBytes += bytesRead;
    included.push({ ...object, version });
    const extension = mediaType === 'image/png' ? 'png' : mediaType === 'image/jpeg' ? 'jpg' : 'pdf';
    const filename = `${ARCHIVE_LABEL[candidate.kind].replaceAll(' ', '-')}-${String(i + 1).padStart(3, '0')}.${extension}`;
    results.push({ kind: 'included', file: { kind: candidate.kind, filename, bytes, mediaType, identifier: candidate.identifier, recordedAt: candidate.recordedAt } });
  }
  return {
    results,
    verify: async () => {
      for (const item of included) {
        signal.throwIfAborted();
        const latest = await db.storage.from(item.bucket).info(item.path);
        if (!latest.data || latest.error || revision(latest.data) !== item.version) {
          throw new DossierArchiveError('An archived file or its access changed. No PDF was saved. Try again.');
        }
      }
      signal.throwIfAborted();
    },
  };
}
