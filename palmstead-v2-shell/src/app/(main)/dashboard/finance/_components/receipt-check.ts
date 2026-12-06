export type ReceiptCheck = {
  amount: "found" | "not_found" | "unreadable";
  merchant: "found" | "not_found" | "unreadable";
  reference: "found" | "not_found" | "unreadable";
  visibleAmounts: number[];
  text: string;
};

const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const cents = (value: number) => Math.round(value * 100);

export function checkReceiptText(text: string, claim: { amount: number; merchant: string; reference: string }): ReceiptCheck {
  const clean = text.replace(/\s+/g, " ").trim();
  const readable = clean.length >= 12;
  const amounts = [...clean.matchAll(/(?:GHS|GH₵|GH¢|₵|GH\s*C)[\s:]*([\d,]+(?:\.\d{1,2})?)/gi)]
    .map((match) => Number(match[1].replaceAll(",", "")))
    .filter((amount) => Number.isFinite(amount) && amount > 0);
  // An unlabelled amount can be a line item, so it is useful for review but never proof of a total.
  const visibleAmounts = [...new Set(amounts)].slice(0, 20);
  const hasClaim = visibleAmounts.some((amount) => cents(amount) === cents(claim.amount));
  const compact = normalized(clean);
  const hasMerchant = normalized(claim.merchant).length >= 4 && compact.includes(normalized(claim.merchant));
  const hasReference = normalized(claim.reference).length >= 4 && compact.includes(normalized(claim.reference));
  return {
    amount: readable ? hasClaim ? "found" : "not_found" : "unreadable",
    merchant: readable ? hasMerchant ? "found" : "not_found" : "unreadable",
    reference: readable ? hasReference ? "found" : "not_found" : "unreadable",
    visibleAmounts,
    text: clean.slice(0, 3000),
  };
}

