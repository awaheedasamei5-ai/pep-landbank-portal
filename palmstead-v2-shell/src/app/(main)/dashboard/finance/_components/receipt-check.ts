export type ReceiptCheck = {
  amount: "found" | "not_found" | "unreadable";
  merchant: "found" | "not_found" | "unreadable";
  payer: "found" | "not_found" | "unreadable" | "not_entered";
  paymentSignal: "found" | "not_found" | "unreadable";
  reference: "found" | "not_found" | "unreadable";
  needsAmountReview?: boolean;
  needsReferenceReview?: boolean;
  negativeStatus?: boolean;
  visibleAmounts: number[];
  text: string;
};

export type ReceiptDecision = "matched" | "review" | "unrelated" | "unreadable";

// A document match is only a relevance check. It never confirms that funds
// reached the company's account; Management still reconciles the transaction.
export function classifyReceipt(check: ReceiptCheck | null): ReceiptDecision {
  if (!check || check.paymentSignal === "unreadable") return "unreadable";
  if (check.paymentSignal === "not_found" || check.amount === "not_found") return "unrelated";
  if (check.amount === "unreadable") return "unreadable";
  if (check.needsAmountReview || check.needsReferenceReview) return "review";
  return check.merchant === "found" || check.payer === "found" ? "matched" : "review";
}

export function canSubmitReceiptEvidence(
  check: ReceiptCheck | null,
  decision: ReceiptDecision,
  canManage: boolean,
  reasonLength: number,
): boolean {
  if (check?.negativeStatus) return false;
  if (decision === "matched") return true;
  if (reasonLength < 20) return false;
  return decision !== "unrelated" || canManage;
}

const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const cents = (value: number) => Math.round(value * 100);

export function checkReceiptText(text: string, claim: {
  amount: number; merchant: string; reference: string; payerName?: string; clientPayment?: boolean;
}): ReceiptCheck {
  const clean = text.replace(/\s+/g, " ").trim();
  const readable = clean.length >= 12;
  const amounts = [...clean.matchAll(/(?:GHS|GH₵|GH¢|GHC|₵|(?:amount|total|paid|received)\s*(?:paid|received|transferred)?\s*[:-])\s*(?:GHS|GHC|GH₵|GH¢|₵)?\s*([\d,]+(?:\.\d{1,2})?)/gi)]
    .map((match) => Number(match[1].replaceAll(",", "")))
    .filter((amount) => Number.isFinite(amount) && amount > 0);
  // Multiple figures or fee/total labels require manual confirmation of the principal.
  const visibleAmounts = [...new Set(amounts)].slice(0, 20);
  const hasClaim = visibleAmounts.some((amount) => cents(amount) === cents(claim.amount));
  const needsAmountReview = !!claim.clientPayment && hasClaim && (visibleAmounts.length > 1 ||
    /\b(?:fees?|charges?|commission|levy|tax|vat|total\s+(?:debited|charged))\b/i.test(clean));
  const compact = normalized(clean);
  const referenceFound = claim.clientPayment ? hasReference(clean, claim.reference) :
    normalized(claim.reference).length >= 4 && compact.includes(normalized(claim.reference));
  const needsReferenceReview = !!claim.clientPayment && Boolean(claim.reference.trim()) && !referenceFound;
  const hasMerchant = normalized(claim.merchant).length >= 4 && compact.includes(normalized(claim.merchant));
  const hasPayer = !!claim.payerName && normalized(claim.payerName).length >= 4 && compact.includes(normalized(claim.payerName));
  // This only detects whether the file resembles completed payment evidence.
  // It cannot prove authenticity or settlement in the company's account.
  const hasPaymentSignal = /\b(?:receipt|transaction|transfer(?:red)?|payment received|paid|cash deposit|mobile money|momo|credited|debited|successful|completed)\b/i.test(clean);
  const negativeStatusPattern = new RegExp(
    "\\b(?:transaction|transfer|payment|deposit|status)\\b.{0,30}\\b(?:failed|declined|rejected|unsuccessful|not successful|cancelled|canceled|reversed|pending|processing|queued|ongoing|abandoned|timed out|timeout|not paid|not completed)\\b" +
      "|\\b(?:failed|declined|rejected|unsuccessful|not successful|cancelled|canceled|reversed|pending|processing|queued|ongoing|abandoned|timed out|timeout|not paid|not completed)\\b.{0,30}\\b(?:transaction|transfer|payment|deposit)\\b",
    "i",
  );
  const negativeStatus = negativeStatusPattern.test(clean);
  return {
    amount: readable ? hasClaim ? "found" : "not_found" : "unreadable",
    merchant: readable ? hasMerchant ? "found" : "not_found" : "unreadable",
    payer: !claim.payerName ? "not_entered" : readable ? hasPayer ? "found" : "not_found" : "unreadable",
    paymentSignal: readable ? hasPaymentSignal && !negativeStatus ? "found" : "not_found" : "unreadable",
    reference: readable ? referenceFound ? "found" : "not_found" : "unreadable",
    needsAmountReview,
    needsReferenceReview,
    negativeStatus,
    visibleAmounts,
    text: clean.slice(0, 3000),
  };
}

function hasReference(text: string, reference: string): boolean {
  const value = normalized(reference);
  return value.length >= 4 && (text.match(/[a-z0-9]+(?:[-/_][a-z0-9]+)*/gi) ?? []).some((token) => normalized(token) === value);
}
