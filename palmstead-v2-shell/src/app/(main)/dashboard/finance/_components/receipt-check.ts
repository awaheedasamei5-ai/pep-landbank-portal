export type ReceiptCheck = {
  amount: "found" | "not_found" | "unreadable";
  merchant: "found" | "not_found" | "unreadable";
  payer: "found" | "not_found" | "unreadable" | "not_entered";
  paymentSignal: "found" | "not_found" | "unreadable";
  reference: "found" | "not_found" | "unreadable";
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
  return check.merchant === "found" || check.payer === "found" ? "matched" : "review";
}

const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const cents = (value: number) => Math.round(value * 100);

export function checkReceiptText(text: string, claim: {
  amount: number; merchant: string; reference: string; payerName?: string;
}): ReceiptCheck {
  const clean = text.replace(/\s+/g, " ").trim();
  const readable = clean.length >= 12;
  const amounts = [...clean.matchAll(/(?:GHS|GH₵|GH¢|GHC|₵|(?:amount|total|paid|received)\s*(?:paid|received|transferred)?\s*[:-])\s*(?:GHS|GHC|GH₵|GH¢|₵)?\s*([\d,]+(?:\.\d{1,2})?)/gi)]
    .map((match) => Number(match[1].replaceAll(",", "")))
    .filter((amount) => Number.isFinite(amount) && amount > 0);
  // An unlabelled amount can be a line item, so it is useful for review but never proof of a total.
  const visibleAmounts = [...new Set(amounts)].slice(0, 20);
  const hasClaim = visibleAmounts.some((amount) => cents(amount) === cents(claim.amount));
  const compact = normalized(clean);
  const hasMerchant = normalized(claim.merchant).length >= 4 && compact.includes(normalized(claim.merchant));
  const hasPayer = !!claim.payerName && normalized(claim.payerName).length >= 4 && compact.includes(normalized(claim.payerName));
  // This only detects whether the file resembles completed payment evidence.
  // It cannot prove authenticity or settlement in the company's account.
  const hasPaymentSignal = /\b(?:receipt|transaction|transfer(?:red)?|payment received|paid|cash deposit|mobile money|momo|credited|debited|successful|completed)\b/i.test(clean);
  return {
    amount: readable ? hasClaim ? "found" : "not_found" : "unreadable",
    merchant: readable ? hasMerchant ? "found" : "not_found" : "unreadable",
    payer: !claim.payerName ? "not_entered" : readable ? hasPayer ? "found" : "not_found" : "unreadable",
    paymentSignal: readable ? hasPaymentSignal ? "found" : "not_found" : "unreadable",
    reference: readable ? hasReference(compact, claim.reference) ? "found" : "not_found" : "unreadable",
    visibleAmounts,
    text: clean.slice(0, 3000),
  };
}

function hasReference(compactText: string, reference: string): boolean {
  const value = normalized(reference);
  return value.length >= 4 && compactText.includes(value);
}
