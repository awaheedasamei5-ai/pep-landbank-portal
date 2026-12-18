const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const notice = 'Cancelled in Palmstead. Client notification is not confirmed.';
const screens = [
  ['register', 'site-visits/screens/SiteVisitsScreen', 'confirmCancellation'],
  ['authorization', 'site-visit-auth/screens/SiteVisitAuthScreen', 'confirmCancel'],
];

class VisitCancellationConflict extends Error {}

function loadHandler(file, functionName, cancel) {
  const source = ts.createSourceFile(file, readFileSync('src/webnext/features/'+file+'.tsx', 'utf8'),
    ts.ScriptTarget.ESNext, true, ts.ScriptKind.TSX);
  function find(node) {
    return ts.isFunctionDeclaration(node) && node.name?.text === functionName
      ? node
      : ts.forEachChild(node, find);
  }
  const handler = find(source).getText(source);
  const notices = [];
  const calls = [];
  const expected = { id: 'fictional-visit' };
  const lock = { current: false };
  const context = {
    cancelExpected: expected, cancellingVisit: expected, canManageVisit: true,
    reason: ' Private fixture reason ', deleteReason: ' Private fixture reason ',
    cancelLock: lock,
    cancelVisit: { mutateAsync: args => { calls.push(args); return cancel(); } },
    setError: () => {}, reset: () => {}, clearCancellation: () => {},
    onConfirmed: (text, error = false) => notices.push({ text, error }),
    setCancelNotice: value => { if (value) notices.push(value); },
    all: { refetch: async () => {} },
    VisitCancellationConflict, canRetryRejectedVisitBooking: () => false,
  };
  const run = runInNewContext(ts.transpile(handler+'\n'+functionName, {target:ts.ScriptTarget.ES2022}), context);
  return { run, notices, calls, expected };
}

for (const [screen, file, fn] of screens) {
  test(screen+': staff see the client follow-up only after the cancellation is verified', async () => {
    let finish;
    const deferred = new Promise(resolve => { finish = resolve; });
    const { run, notices, calls, expected } = loadHandler(file, fn, () => deferred);
    const first = run();
    await run();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].expected, expected);
    assert.equal(calls[0].reason, 'Private fixture reason');
    assert.equal(notices.length, 0);
    finish({ id: expected.id, deletedAt: '2026-12-17T20:00:00Z', contact: '' });
    await first;
    assert.equal(notices.length, 1);
    assert.equal(notices[0].text, notice);
    assert.equal(notices[0].error, false);
  });

  test(screen+': stale snapshots and unverified writes never show cancellation success', async () => {
    for (const failure of [new VisitCancellationConflict('Booking changed.'), new Error('Response lost')]) {
      const { run, notices } = loadHandler(file, fn, async () => { throw failure; });
      await run();
      assert.equal(notices.length, 1);
      assert.equal(notices[0].error, true);
      assert.doesNotMatch(notices[0].text, /Cancelled in Palmstead|Client notification/);
    }
  });
}
