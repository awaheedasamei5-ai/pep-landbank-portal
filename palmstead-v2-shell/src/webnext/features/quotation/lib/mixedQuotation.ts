export type QuoteLineInput = { label: string; quantity: string; unitPrice: string; discountPerPlot: string };
export type PercentDeposit = { percent: string; includeInterest: boolean };
export type ScheduleInput =
  | { mode: 'cash' }
  | { mode: 'equal' | 'manual'; months: number; deposit: string; percentDeposit?: PercentDeposit; noDeposit?: boolean; financeCharge: string; amounts: string[] };
export type QuoteClientInput = { name: string; contact: string; email: string; address: string };

export function pesewas(value: string, field: string, optional = false, maxWholeDigits = 12): bigint {
  const clean = value.trim();
  if (!clean && optional) return BigInt(0);
  if (!/^\d+(?:\.\d{1,2})?$/.test(clean) || clean.split('.')[0].length>maxWholeDigits) throw new Error(field + ': enter a non-negative amount with up to two decimal places.');
  const [cedis, fraction = ''] = clean.split('.');
  return BigInt(cedis) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
}

const wholeFormat = new Intl.NumberFormat('en-GH');
export function cedis(amount: bigint): string {
  return 'GH₵' + wholeFormat.format(amount / BigInt(100)) + '.' + String(amount % BigInt(100)).padStart(2, '0');
}
export function moneyInput(amount: bigint): string {
  return String(amount / BigInt(100)) + '.' + String(amount % BigInt(100)).padStart(2, '0');
}
const sum = (values: readonly bigint[]) => values.reduce((total, item) => total + item, BigInt(0));
export function quoteClientRows(input: QuoteClientInput): [string, string][] {
  const rows: [string, string][] = [['Client',input.name],['Phone',input.contact],['Email',input.email],['Address',input.address]];
  return rows.map(([label,value]): [string,string] => [label,value.trim()]).filter(([,value])=>value.length>0);
}

export function reconcileMixedQuote(inputs: readonly QuoteLineInput[], payment: ScheduleInput) {
  if (!inputs.length || inputs.length > 40) throw new Error('Add 1 to 40 plot lines.');
  const lines = inputs.map((input, index) => {
    const n = index + 1;
    const label = input.label.trim();
    if (!label || label.length > 80) throw new Error('Line '+n+': enter a plot size or description (up to 80 characters).');
    if (!/^\d{1,4}$/.test(input.quantity.trim()) || Number(input.quantity) < 1) throw new Error('Line '+n+': quantity must be a whole number of plots.');
    const quantity = Number(input.quantity);
    const unitPrice = pesewas(input.unitPrice, 'Line '+n+' unit price');
    const discountPerPlot = pesewas(input.discountPerPlot, 'Line '+n+' discount per plot', true);
    if (!unitPrice) throw new Error('Line '+n+': unit price must be more than zero.');
    if (discountPerPlot > unitPrice) throw new Error('Line '+n+': discount cannot exceed the unit price.');
    const gross = unitPrice * BigInt(quantity);
    const discount = discountPerPlot * BigInt(quantity);
    return { label, quantity, unitPrice, discountPerPlot, gross, discount, net: gross - discount };
  });
  const gross = sum(lines.map(x=>x.gross));
  const discount = sum(lines.map(x=>x.discount));
  const net = gross - discount;
  if (payment.mode === 'cash') return { lines, gross, discount, net, financeCharge:BigInt(0), grandTotal:net, deposit:BigInt(0), installments:[], months:0 };
  const months = payment.months;
  if (!Number.isSafeInteger(months) || months < 1 || months > 36) throw new Error('Enter a term from 1 to 36 months.');
  const financeCharge = pesewas(payment.financeCharge, 'Agreed installment charge', true);
  const grandTotal = net + financeCharge;
  let deposit: bigint;
  if (payment.noDeposit) {
    if (payment.mode !== 'equal') throw new Error('No deposit requires equal monthly installments.');
    deposit = BigInt(0);
  } else if (payment.percentDeposit) {
    const percent=pesewas(payment.percentDeposit.percent,'Deposit percent',false,3);
    if(percent>BigInt(10000))throw new Error('Deposit percent must be between 0 and 100.');
    deposit=((payment.percentDeposit.includeInterest?grandTotal:net)*percent+BigInt(5000))/BigInt(10000);
  } else deposit=pesewas(payment.deposit, 'Deposit', true);
  if (deposit > grandTotal) throw new Error('The deposit cannot exceed the quotation total.');
  const remainder = grandTotal - deposit;
  if (remainder === BigInt(0)) throw new Error('No balance remains for installments. Choose cash payment.');
  if (payment.noDeposit && remainder < BigInt(months)) throw new Error('The total must cover at least one pesewa per installment.');
  let amounts: bigint[];
  if (payment.mode === 'equal') {
    const term = BigInt(months);
    const base = remainder / term;
    const extra = remainder % term;
    amounts = Array.from({length:months}, (_,i)=>base + (BigInt(i)<extra ? BigInt(1):BigInt(0)));
  } else {
    if (payment.amounts.length !== months) throw new Error('Enter the amount for every month. Use 0 for an agreed month with no payment.');
    amounts = payment.amounts.map((value,i)=>pesewas(value,'Month '+(i+1),false,20));
    const scheduled = sum(amounts);
    if (scheduled !== remainder) {
      const extra = scheduled > remainder;
      throw new Error('The schedule is '+cedis(extra ? scheduled-remainder : remainder-scheduled)+(extra?' over the balance.':' short of the balance.'));
    }
  }
  let remaining = remainder;
  const installments = amounts.map((amount,i) => { remaining -= amount; return { month:i+1, amount, remaining }; });
  if (remaining !== BigInt(0) || remaining < BigInt(0) || sum(lines.map(x=>x.net)) !== net) throw new Error('The quotation does not reconcile.');
  return { lines, gross, discount, net, financeCharge, grandTotal, deposit, installments, months };
}
export type MixedQuote = ReturnType<typeof reconcileMixedQuote>;
