import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASH_PLOT_SIZES, isCashPlotSize, matchesCatalogDimensions } from '../src/webnext/shared/lib/plotSizeCatalog.ts';
import { catalogVisitInterest } from '../src/webnext/features/site-visits/lib/catalogVisitInterest.ts';
import { isMatchingSavedVisit } from '../src/webnext/features/site-visits/lib/bookingOutcome.ts';

test('confirmed dimensions and cash prices are shared, and unknown keys are not presets', () => {
  assert.equal(CASH_PLOT_SIZES['70x70'].unitPrice, 33600);
  assert.equal(CASH_PLOT_SIZES['100x100'].unitPrice, 69000);
  for (const value of [null, '70x100', [], ['70x70'], 'toString', '__proto__']) {
    assert.equal(isCashPlotSize(value), false);
  }
});

test('booking persists the actual dimensions and physical quantity with no Full Plot fallthrough', () => {
  assert.deepEqual(catalogVisitInterest('70x70', '1'), { quantity: 1, plot: '1 plot · 70 × 70 ft' });
  assert.deepEqual(catalogVisitInterest('100x100', '3'), { quantity: 3, plot: '3 plots · 100 × 100 ft' });
  for (const invalid of ['', '0', '0.5', '-1', '1e2', '9007199254740992']) {
    assert.equal(catalogVisitInterest('70x70', invalid), null);
  }
});

test('the booking check rejects a response that lost the chosen size or changed the quantity', () => {
  const booking = { name: 'Fictional', contact: '0240000000', site: 'Fixture', visitDate: '2026-12-27', plot: '3 plots · 100 × 100 ft' };
  const saved = { ...booking, agentKey: 'fixture', id: 'visit' };
  assert.equal(isMatchingSavedVisit(saved, booking, 'fixture', false), true);
  assert.equal(isMatchingSavedVisit({ ...saved, plot: '3 Plots (70x100)' }, booking, 'fixture', false), false);
  assert.equal(isMatchingSavedVisit({ ...saved, plot: null }, booking, 'fixture', false), false);
});

test('Inventory filters only match dimensions actually recorded on the plot', () => {
  assert.equal(matchesCatalogDimensions('70x70', 70, 70), true);
  assert.equal(matchesCatalogDimensions('100x100', 100, 100), true);
  assert.equal(matchesCatalogDimensions('70x70', 49, 100), false);
  assert.equal(matchesCatalogDimensions('100x100', undefined, 100), false);
  assert.equal(matchesCatalogDimensions('100x100', 70, 100), false);
});

test('two 70×70 and three 100×100 plots quote GH₵274,200 without borrowing legacy discounts', async () => {
  const { reconcileMixedQuote } = await import('../src/webnext/features/quotation/lib/mixedQuotation.ts');
  const quote = reconcileMixedQuote([
    { label: CASH_PLOT_SIZES['70x70'].label, quantity: '2', unitPrice: String(CASH_PLOT_SIZES['70x70'].unitPrice), discountPerPlot: '' },
    { label: CASH_PLOT_SIZES['100x100'].label, quantity: '3', unitPrice: String(CASH_PLOT_SIZES['100x100'].unitPrice), discountPerPlot: '' },
  ], { mode: 'cash' });
  assert.deepEqual(quote.lines.map((line) => line.net), [6720000n, 20700000n]);
  assert.equal(quote.discount, 0n);
  assert.equal(quote.grandTotal, 27420000n);
});

test('price settings affect unsaved quotes only; confirmed sale terms use pesewas and agreed charges', async () => {
  const { cashCatalogPrice, isValidCatalogPrice } = await import('../src/webnext/shared/lib/plotSizeCatalog.ts');
  const { calculateCatalogSalesTerms, catalogEqualSchedule } = await import('../src/webnext/features/quotation/lib/catalogSalesTerms.ts');
  const terms = { plotType: '70 × 70 ft', quantity: 2, unitPrice: 33600, discount: 0.09, paymentPlan: '3 Months', extendedCharge: '750.19' };
  assert.equal(cashCatalogPrice('70x70', { plotPrice70x70: 35000.21 }), 35000.21);
  assert.equal(cashCatalogPrice('100x100', { plotPrice70x70: 35000.21 }), 69000);
  for (const invalid of ['', '0', '-1', '300.019', '1e3', 'NaN']) assert.equal(isValidCatalogPrice(invalid), false);
  const record = calculateCatalogSalesTerms(terms);
  assert.deepEqual(record, { listPrice: 33600, gross: 67200, net: 67199.91, interest: 750.19, grand: 67950.10, disc: 0.09 });
  assert.equal(calculateCatalogSalesTerms({...terms, extendedCharge:''}), null);
  assert.equal(calculateCatalogSalesTerms({...terms, quantity: 0.5}), null);
  const installments = catalogEqualSchedule(record.grand, 20000, 3);
  assert.deepEqual(installments.map(x=>x.payment), [15983.37,15983.37,15983.36]);
  assert.equal(installments[2].closing,0);
});
