import { moneyInput, pesewas } from './mixedQuotation';
import { interestFor, type PaymentPlanKey } from './quotationLogic';
import type { Config } from '../../../types/domain';

type InterestLine = { preset: string; quantity: string };
type InterestSettings = Pick<Config, 'int3' | 'int6' | 'int9' | 'int12'>;

export function canUseCompanyInterest(lines: readonly InterestLine[], months: number) {
  return lines.length > 0 && [3, 6, 9, 12].includes(months) && lines.every(line => line.preset === 'full');
}

export function resolveMixedInterest(input: {
  lines: readonly InterestLine[];
  months: number;
  cash: boolean;
  useAgreed: boolean;
  agreed: string;
  config?: InterestSettings;
}): string {
  if (input.cash) return '0.00';
  if (input.useAgreed || !canUseCompanyInterest(input.lines, input.months)) {
    if (!input.agreed.trim()) throw new Error('Enter the agreed extended payment charge, or enter 0 if there is no charge.');
    return moneyInput(pesewas(input.agreed, 'Agreed extended payment charge'));
  }
  if (!input.config) throw new Error('Quotation Settings have not loaded. Retry or enter the agreed charge.');
  const rate = pesewas(String(interestFor(input.config, (input.months + ' Months') as PaymentPlanKey)), 'Company extended payment charge');
  const units = input.lines.reduce((sum, line) => {
    if (!/^\d{1,4}$/.test(line.quantity.trim()) || Number(line.quantity) < 1) throw new Error('Quantity must be a whole number of plots.');
    return sum + BigInt(line.quantity.trim());
  }, BigInt(0));
  return moneyInput(rate * units);
}
