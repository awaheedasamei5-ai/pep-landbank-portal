import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogVisitInterest, isCatalogVisitInterest } from '../src/webnext/features/site-visits/lib/catalogVisitInterest.ts';

test('catalogue preferences preserve both dimensions and whole quantities', () => {
  assert.deepEqual(catalogVisitInterest('70x70', '1'), { quantity: 1, plot: '1 plot · 70 × 70 ft' });
  assert.deepEqual(catalogVisitInterest('100x100', '2'), { quantity: 2, plot: '2 plots · 100 × 100 ft' });
  for (const n of ['', '0', '-1', '1.5', '1e2', '9007199254740992']) assert.equal(catalogVisitInterest('70x70', n), null);
});

test('only catalogue preference labels are excluded from automatic deal conversion', () => {
  for (const text of ['1 plot · 70 × 70 ft', '2 plots · 100 × 100 ft']) assert.equal(isCatalogVisitInterest(text), true);
  for (const text of [null, 'Half Plot', '2 plots', '100x100', '70 x 70 ft', '100 × 100 ft']) assert.equal(isCatalogVisitInterest(text), false);
});
