import type { QuotationTotals, TechnicalQuotationTotals } from './quotationLogic';

// Validate the displayed currency values independently of the calculator.
// Only used for new draft downloads, not regeneration of historical leads.
export function assertNewQuotationReconciles(q: QuotationTotals | TechnicalQuotationTotals) {
  const failed = () => new Error('This quotation does not balance to the pesewa. Review the prices, interest and payment schedule before downloading.');
  const minor = (value: number) => {
    const result = Math.round(value * 100);
    if (!Number.isSafeInteger(result) || value < 0) throw failed();
    return BigInt(result);
  };
  const list = minor('listTotal' in q ? q.listTotal : q.gross);
  const discount = minor(q.discountTotal);
  const net = minor(q.net);
  const interest = minor(q.interestTotal);
  const total = minor(q.grand);
  const deposit = minor(q.deposit);
  let due = minor(q.balance);
  if (list - discount !== net || net + interest !== total || deposit + due !== total || q.schedule.length !== q.planMonths) throw failed();
  if (q.planMonths === 0) {
    if (interest !== BigInt(0) || deposit !== BigInt(0)) throw failed();
    return;
  }
  q.schedule.forEach((row, i) => {
    if (row.month !== i + 1 || minor(row.opening) !== due) throw failed();
    due -= minor(row.payment);
    if (minor(row.closing) !== due) throw failed();
  });
  if (due !== BigInt(0)) throw failed();
}
