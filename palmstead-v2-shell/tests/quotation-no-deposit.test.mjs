import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { reconcileMixedQuote } from '../src/webnext/features/quotation/lib/mixedQuotation.ts';
import { assertNewQuotationReconciles } from '../src/webnext/features/quotation/lib/quotationExportCheck.ts';

const hook = registerHooks({
  resolve(specifier, context, next) {
    return next(context.parentURL?.endsWith('/quotationLogic.ts') && ['./catalogSalesTerms', '../../../shared/lib/plotSizeCatalog'].includes(specifier) ? specifier + '.ts' : specifier, context);
  },
});
const { computeQuotationTotals, computeTechnicalQuotationTotals, readNoDepositTerms } = await import('../src/webnext/features/quotation/lib/quotationLogic.ts').finally(() => hook.deregister());
const config = { fullPrice: 40000.01, fullDiscount: 0, halfPrice: 21000.02, halfDiscount: 0, int3: 501.05, int6: 1200.02, int9: 2000.03, int12: 3000.04, defaultDepositPct: 30,
  techFullPlotLengthFt: 100, techFullPlotWidthFt: 70, techHalfPlotLengthFt: 70, techHalfPlotWidthFt: 50 };
const none = { mode: 'none' };
const minor = (n) => Math.round(n * 100);
function check(q, expected) {
  const b = q.schedule.map(row => minor(row.payment));
  assertNewQuotationReconciles(q);
  assert.equal(q.depositMode, 'none');
  assert.equal(q.deposit, 0);
  assert.equal(q.balance, q.grand);
  assert.equal(minor(q.grand), expected);
  assert.equal(b.reduce((a, c) => a + c, 0), expected);
  assert.equal(q.schedule.at(-1).closing, 0);
  assert.ok(Math.max(...b) - Math.min(...b) <= 1);
}
test('standard no-deposit spreads the plot price and all plan charges exactly for up to 1500 plots', () => {
  for (const count of [1, 2, 3, 1500]) {
    for (const [months, charge] of [[3, 50105], [6, 120002], [9, 200003], [12, 300004]]) {
      const q = computeQuotationTotals(config, 'Full Plot', count, months + ' Months', true, none);
      check(q, (4000001 + charge) * count);
    }
  }
  const q = computeQuotationTotals({...config, fullPrice:40000, int9:2000}, 'Full Plot', 1, '9 Months', false, none);
  assert.deepEqual(q.schedule.map(x => minor(x.payment)), [466667,466667,466667,466667,466667,466667,466666,466666,466666]);
});
test('technical no-deposit preserves area pricing and the existing technical charge rule', () => {
  for (const count of [1, 2, 3, 1500]) {
    const q = computeTechnicalQuotationTotals(config, count, 0, [], '9 Months', null, true, none);
    check(q, 4000001 * count + Math.round(2000.03 * count)*100);
  }
  const lot = {shape:'trapezoidal',a:46,b:63,h:84,len:'',wid:''};
  const q = computeTechnicalQuotationTotals(config, 1, 2, [lot], '6 Months', null, false, none, {mode:'amount',value:1.03});
  check(q, minor(q.gross) - 103 + minor(q.interestTotal));
});
test('mixed no-deposit ignores old deposit controls and reconciles every term from 1 to 36', () => {
  const lines = [{label:'70 × 100',quantity:'1500',unitPrice:'40000.01',discountPerPlot:'1.12'},{label:'70 × 70',quantity:'3',unitPrice:'33600.01',discountPerPlot:'0.07'}];
  const expected = 3999889n * 1500n + 3359994n * 3n + 222223n;
  for (let months = 1; months <= 36; months++) {
    const q = reconcileMixedQuote(lines, {mode:'equal',months,noDeposit:true,deposit:'400',percentDeposit:{percent:'30',includeInterest:true},financeCharge:'2222.23',amounts:[]});
    assert.equal(q.deposit, 0n);
    assert.equal(q.grandTotal, expected);
    assert.equal(q.installments.at(-1).remaining, 0n);
    const amounts=q.installments.map(row=>row.amount);
    assert.equal(amounts.reduce((a,b)=>a+b,0n),expected);
    assert.ok(amounts[0] - amounts.at(-1) <= 1n);
  }
  assert.throws(() => reconcileMixedQuote(lines,{mode:'manual',months:9,noDeposit:true,deposit:'0',financeCharge:'0',amounts:[]}), /requires equal/);
});
test('standard, agreed percent, fixed deposit and cash remain distinct', () => {
  const q = (mode, plan='9 Months') => computeQuotationTotals(config,'Full Plot',1,plan,false,mode);
  assert.equal(q(null).deposit,12000);
  assert.equal(q({mode:'percent',value:20}).deposit,8000);
  assert.equal(q({mode:'amount',value:1.23}).deposit,1.23);
  const cash = q(none,'Full Payment');
  assert.equal(cash.planMonths,0);
  assert.equal(cash.grand,40000.01);
  assert.equal(cash.deposit,0);
  assert.notEqual(cash.depositMode,'none');
  assert.throws(() => computeQuotationTotals({...config,fullPrice:0.01,int9:0},'Full Plot',1,'9 Months',false,none), /one pesewa/);
});

test('custom quote terms use an explicitly agreed total charge without inheriting preset rates', () => {
  for (const months of [1, 7, 13, 36]) {
    const custom = { mode: 'none', terms: readNoDepositTerms(String(months), '2000.09') };
    const standard = computeQuotationTotals(config, 'Full Plot', 3, '9 Months', false, custom);
    const technical = computeTechnicalQuotationTotals(config, 3, 0, [], '9 Months', null, false, custom);
    for (const q of [standard, technical]) {
      assert.equal(q.planMonths, months);
      check(q, 12000003 + 200009);
    }
  }
  assert.throws(() => readNoDepositTerms('9', ''), /agreed total/);
  assert.throws(() => readNoDepositTerms('37', '0'), /1 to 36/);
  assert.throws(() => readNoDepositTerms('6.5', '0'), /1 to 36/);
});
