export type CompanySignal = 'high-priority' | 'allocation-ready';

export function readCompanySignal(value: string | null): CompanySignal | null {
  return value === 'high-priority' || value === 'allocation-ready' ? value : null;
}

/** Keep the report context when opening a company client or returning to the register.
 * Staff filters or roles never belong in company links. */
export function companyRegisterSearch(source: Pick<URLSearchParams, 'get'>) {
  const params = new URLSearchParams({ view: 'register' });
  const report = source.get('report');
  const signal = readCompanySignal(source.get('focus'));
  if (report) params.set('report', report);
  if (source.get('balanceScope') === 'added') params.set('balanceScope', 'added');
  if (signal) params.set('focus', signal);
  return `?${params.toString()}`;
}
