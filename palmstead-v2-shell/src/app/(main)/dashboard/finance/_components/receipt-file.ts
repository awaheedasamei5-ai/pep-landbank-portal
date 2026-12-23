const MAX_PROOF_BYTES = 5 * 1024 * 1024;
const PROOF_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

export function validatePaymentProofFile(file: Blob & { name?: string }) {
  const name = file.name?.toLowerCase() ?? "";
  const type = (file.type && file.type !== "application/octet-stream" ? file.type : "") || (name.endsWith(".pdf") ? "application/pdf" :
    name.endsWith(".png") ? "image/png" : /\.jpe?g$/.test(name) ? "image/jpeg" : "");
  const allowed = PROOF_TYPES.find((value) => value === type);
  if (!allowed || file.size <= 0 || file.size > MAX_PROOF_BYTES) {
    throw new Error("Choose a PDF, JPEG or PNG payment proof up to 5 MB.");
  }
  return allowed;
}

export async function validatePaymentProofContent(file: Blob & { name?: string }) {
  const type = validatePaymentProofFile(file);
  const header = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const pdf = type === "application/pdf" && header.some((byte, index) =>
    byte === 37 && header[index + 1] === 80 && header[index + 2] === 68 &&
    header[index + 3] === 70 && header[index + 4] === 45);
  const png = type === "image/png" && header.length >= 8 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => header[index] === byte);
  const jpeg = type === "image/jpeg" && header.length >= 3 &&
    header[0] === 255 && header[1] === 216 && header[2] === 255;
  if (!pdf && !png && !jpeg) {
    throw new Error("This file is not a valid PDF, JPEG or PNG. Choose the original payment receipt.");
  }
  return type;
}
