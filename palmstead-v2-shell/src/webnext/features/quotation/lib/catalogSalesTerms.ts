import { catalogSalesSize } from '../../../shared/lib/plotSizeCatalog.ts';

function minor(value: number | string) {
  if (typeof value === 'string' && !/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const amount = Number(value);
  const cents = Math.round(amount * 100);
  return Number.isSafeInteger(cents) && amount >= 0 && Math.abs(amount * 100 - cents) < 1e-6 ? cents : null;
}

/** Commercial lots use a whole-plot quantity and never inherit legacy rates. */
export function calculateCatalogSalesTerms(input: {
  plotType: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  paymentPlan: string;
  extendedCharge: string;
}) {
  const size = catalogSalesSize(input.plotType);
  if (!size || !Number.isSafeInteger(input.quantity) || input.quantity < 1) return null;
  const list = minor(input.unitPrice);
  const disc = minor(input.discount);
  const interest = input.paymentPlan === 'Full Payment' ? 0 :
    ['3 Months', '6 Months', '9 Months', '12 Months'].includes(input.paymentPlan) ? minor(input.extendedCharge) : null;
  if (list === null || list < 1 || disc === null || interest === null) return null;
  const gross = list * input.quantity;
  const grand = gross - disc + interest;
  if (!Number.isSafeInteger(gross) || !Number.isSafeInteger(grand) || disc > gross || grand <= 0) return null;
  return { net: (gross - disc) / 100, interest: interest / 100, grand: grand / 100, disc: disc / 100, listPrice: size.unitPrice, gross: gross / 100 };
}

/** Same pesewa distribution as equal payments in the quotation builder. */
export function catalogEqualSchedule(grand: number, deposit: number, months: number) {
  const grandMinor = minor(grand), depositMinor = minor(deposit);
  if (grandMinor == null || depositMinor == null || depositMinor > grandMinor || !Number.isSafeInteger(months) || months < 1 || months > 36) throw new Error('Verify the saved payment schedule.');
  let remainder = grandMinor - depositMinor;
  const base = Math.floor(remainder / months), extra = remainder % months;
  return Array.from({ length: months }, (_, index) => {
    const opening = remainder;
    const payment = base + (index < extra ? 1 : 0);
    remainder -= payment;
    return { month: index + 1, opening: opening / 100, payment: payment / 100, closing: remainder / 100 };
  });
}
