const MAX_QUOTE_PDF_BYTES = 1024 * 1024;

export type MixedQuoteOriginal = { hex: string; sha256: string };

export async function prepareMixedQuoteOriginal(buffer: ArrayBuffer): Promise<MixedQuoteOriginal> {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 12 || bytes.length > MAX_QUOTE_PDF_BYTES ||
    String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') {
    throw new Error('The original quotation could not be prepared.');
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  const toHex = (values: Uint8Array) => Array.from(values, b => b.toString(16).padStart(2, '0')).join('');
  return { hex: '\\x' + toHex(bytes), sha256: toHex(digest) };
}

export async function verifyMixedQuoteOriginal(hex: unknown, digest: unknown): Promise<ArrayBuffer> {
  if (typeof hex !== 'string' || hex.length > MAX_QUOTE_PDF_BYTES * 2 + 2 || !/^\\x(?:[0-9a-f]{2})+$/i.test(hex) ||
    typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) {
    throw new Error('The original quotation PDF did not pass verification.');
  }
  const buffer = new ArrayBuffer((hex.length - 2) / 2);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(2 + i * 2, 4 + i * 2), 16);
  if ((await prepareMixedQuoteOriginal(buffer)).sha256 !== digest) throw new Error('The original quotation PDF did not pass verification.');
  return buffer;
}

export function saveOriginalQuoteDownload(bytes: ArrayBuffer, filename: string) {
  const href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 30_000);
}
