const MAX_PROOF_BYTES = 5 * 1024 * 1024;
const PROOF_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

export function validatePaymentProofFile(file: Blob & { name?: string }) {
  const name = file.name?.toLowerCase() ?? "";
  const type = file.type || (name.endsWith(".pdf") ? "application/pdf" :
    name.endsWith(".png") ? "image/png" : /\.jpe?g$/.test(name) ? "image/jpeg" : "");
  const allowed = PROOF_TYPES.find((value) => value === type);
  if (!allowed || file.size <= 0 || file.size > MAX_PROOF_BYTES) {
    throw new Error("Choose a PDF, JPEG or PNG payment proof up to 5 MB.");
  }
  return allowed;
}
