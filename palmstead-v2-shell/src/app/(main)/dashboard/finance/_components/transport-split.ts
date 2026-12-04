export type TransportWeek = { date: string; amountPesewas: number };

export function payoutFridays(month: string): string[] {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Choose a valid month.");
  const [year, part] = month.split("-").map(Number);
  const cursor = new Date(Date.UTC(year, part - 1, 1));
  const dates: string[] = [];
  while (cursor.getUTCMonth() === part - 1) {
    if (cursor.getUTCDay() === 5) dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function stableSeed(value: string): number {
  let hash = 2166136261;
  for (const char of value) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function splitTransportTarget(
  amountPesewas: number,
  dates: string[],
  staffKey: string,
  month: string,
): TransportWeek[] {
  if (!Number.isSafeInteger(amountPesewas) || amountPesewas < 0)
    throw new Error("Enter a valid monthly amount in pesewas.");
  if (dates.length !== 4 && dates.length !== 5) throw new Error("Choose a month with four or five payout Fridays.");
  const baseWeights = dates.length === 4 ? [85, 95, 105, 115] : [80, 90, 100, 110, 120];
  const shift = stableSeed(staffKey) + Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));
  const weights = dates.map((_, index) => baseWeights[(index + shift) % dates.length]);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const raw = weights.map((weight) => (amountPesewas * weight) / totalWeight);
  const parts = raw.map(Math.floor);
  let remainder = amountPesewas - parts.reduce((sum, value) => sum + value, 0);
  const ranked = raw.map((value, index) => ({ index, fraction: value - parts[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let index = 0; index < remainder; index++) parts[ranked[index].index] += 1;
  remainder = amountPesewas - parts.reduce((sum, value) => sum + value, 0);
  if (remainder !== 0) throw new Error("The weekly split did not reconcile.");
  if (amountPesewas > 0 && (parts.some((part) => part <= 0) || new Set(parts).size !== dates.length))
    throw new Error("This monthly amount is too small to produce different positive amounts every week.");
  return dates.map((date, index) => ({ date, amountPesewas: parts[index] }));
}

