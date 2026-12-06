type Payee = { key: string; name: string };

export function payeeLabels(payees: readonly Payee[]): Map<string, string> {
  const byKey = new Map<string, string>();
  for (const { key, name } of payees) byKey.set(key, name);
  const byName = new Map<string, string[]>();
  for (const [key, name] of byKey) {
    const folded = name.trim().toLocaleLowerCase("en-GH");
    const keys = byName.get(folded) ?? [];
    keys.push(key);
    byName.set(folded, keys);
  }

  const labels = new Map(byKey);
  for (const keys of byName.values()) {
    if (keys.length < 2) continue;
    const shortKeys = new Set(keys.map((key) => key.slice(-8)));
    for (const key of keys) {
      const reference = shortKeys.size === keys.length ? key.slice(-8) : key;
      labels.set(key, `${byKey.get(key)} [${reference}]`);
    }
  }
  return labels;
}

export function summarizeReportPayees(payees: readonly (Payee & { amount: number })[]) {
  const labels = payeeLabels(payees);
  const totals = new Map<string, number>();
  for (const { key, amount } of payees) totals.set(key, (totals.get(key) ?? 0) + amount);
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, amount]) => ({ label: labels.get(key) ?? key, amount }));
}
