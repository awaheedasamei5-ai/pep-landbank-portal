import type { CashPlotSize } from "../../../shared/lib/plotSizeCatalog";
import {
  parseContractCediToPesewas, type ContractPaymentResult,
} from "./contractPaymentBasis";

export type ContractPdfPaymentOptions = {
  /** Already reviewed by the generator. Group contracts remain on their separate approved layout. */
  payment: Extract<ContractPaymentResult, { kind: "ready" }>;
};

export type ContractPdfRenderOptions = Partial<ContractPdfPaymentOptions> & {
  standalonePlotSize?: CashPlotSize;
  registration?: { paymentMethod?: string; referral?: string; salesExecutive?: string; plotId?: string };
};

const registrationPaymentOptions = [
  ["Cheque", "1. Cheque"],
  ["Bank deposit", "2. Bank deposit"],
  ["Momo", "3. Momo"],
  ["Cash", "4. Cash"],
  ["Bank Transfer", "5. Bank Transfer"],
] as const;
export const CONTRACT_REGISTRATION_PAYMENT_METHODS = registrationPaymentOptions.map(([method]) => method);
export const CONTRACT_REGISTRATION_PAYMENT_CHECKBOXES = registrationPaymentOptions.map(([, label]) => label);
export const GROUP_REGISTRATION_PAYMENT_CHECKBOXES = registrationPaymentOptions
  .filter(([method]) => method !== "Cash").map(([, label]) => label);
export const CONTRACT_REGISTRATION_REFERRALS = ["Facebook", "Instagram", "LinkedIn", "Google", "TikTok", "Website", "Friends and Relatives", "Sales Executive"] as const;
// The printed form uses exact legacy option labels, so translate the editor's
// friendly names once and never infer checkboxes from receipts or customer data.
const referralCheckboxes = ["1.Facebook", "2. Instagram", "3. LinkedIn", "4. Google", "5. TikTok", "6. Website", "7.Friends and Relatives", "8. Sales Executive"] as const;

export function contractRegistrationPdfFields(registration?: ContractPdfRenderOptions["registration"]) {
  const payment = registration?.paymentMethod;
  const referral = registration?.referral;
  const paymentIndex = (CONTRACT_REGISTRATION_PAYMENT_METHODS as readonly string[]).indexOf(payment ?? "");
  const referralIndex = (CONTRACT_REGISTRATION_REFERRALS as readonly string[]).indexOf(referral ?? "");
  const salesExecutive = registration?.salesExecutive?.trim() ?? "";
  if ((payment && paymentIndex < 0) || (referral && referralIndex < 0)
    || salesExecutive.length > 120 || /[\u0000-\u001f\u007f]/.test(salesExecutive)) {
    throw new Error("Check the Contract of Sale registration details before previewing the document.");
  }
  return {
    paymentCheckbox: CONTRACT_REGISTRATION_PAYMENT_CHECKBOXES[paymentIndex] ?? "",
    referralCheckbox: referralCheckboxes[referralIndex] ?? "",
    salesExecutive,
  };
}

const paymentLabel = {
  unpaid: "No payment recorded",
  deposit: "Deposit recorded",
  installment: "Installment payment recorded",
  partial: "Partial payment recorded",
  "paid-in-full": "Paid in full",
} as const;

function pdfMoney(pesewas: number): string {
  return "GHS " + (pesewas / 100).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Narrow PDF projection for Official Use and §1.3. Never supplies a new
 * installment schedule, claims a receipt was issued, or prints audit reasons.
 */
export function contractPaymentPdfFields(
  { payment }: ContractPdfPaymentOptions,
  agreedTotal: number,
  isOutright: boolean,
) {
  if (!payment || payment.kind !== "ready"
    || !["approved-ledger", "manual-linked", "manual-standalone"].includes(payment.source)
    || parseContractCediToPesewas(agreedTotal) !== payment.totalPesewas
    || !Number.isSafeInteger(payment.paidPesewas) || payment.paidPesewas < 0
    || payment.paidPesewas > payment.totalPesewas || payment.balancePesewas !== payment.totalPesewas - payment.paidPesewas
    || !Object.hasOwn(paymentLabel, payment.state)
    || (payment.paidPesewas === 0) !== (payment.state === "unpaid")
    || (payment.balancePesewas === 0) !== (payment.state === "paid-in-full")) {
    throw new Error("The contract payment figures changed. Review the payment section and preview again.");
  }

  const manual = payment.source !== "approved-ledger";
  const isFull = payment.state === "paid-in-full";
  const hasPayment = payment.paidPesewas > 0;
  const amount = pdfMoney(payment.paidPesewas);
  const balance = pdfMoney(payment.balancePesewas);
  const paymentStatus = paymentLabel[payment.state] + (manual ? " (manual declaration)" : " (approved ledger)");
  const recordedAs = payment.state === "deposit"
    ? "a deposit" : payment.state === "installment"
      ? "an installment payment" : payment.state === "partial"
        ? "a partial payment" : "full payment";
  const acknowledgement = !hasPayment
    ? undefined
    : manual
      ? `${amount} is declared as ${recordedAs} toward the purchase price under this Agreement. Finance has not verified the declaration.`
      : `The approved Finance ledger records ${amount} as ${recordedAs} toward the purchase price under this Agreement.`;
  const due = isFull
    ? "No balance remains under the agreed consideration."
    : isOutright
      ? `The remaining balance of ${balance} is due upon execution of this Agreement.`
      : `The remaining balance of ${balance} is payable on the agreed payment terms. Amounts already paid are credited against the consideration and are not due again.`;
  return {
    amountPaidField: amount.slice(4),
    statusAndBalance: paymentStatus + " | Balance " + balance,
    transactionPaymentClause: acknowledgement ? acknowledgement + " " + due : undefined,
    // The old schedule is calculated from the whole price minus the agreed
    // deposit and does not know how many of its installments were paid.
    // Once a payment is recorded, stop restating it as a new amount owed.
    showDefaultInstallmentFields: !hasPayment,
    // Retain a future due-date rule on installments with a balance; it is
    // not another payment amount. Fully paid contracts carry no such due date.
    hasRemainingInstallments: !isOutright && !isFull,
  };
}
