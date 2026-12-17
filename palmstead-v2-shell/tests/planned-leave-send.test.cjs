const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync, existsSync } = require('node:fs');
const { resolve, dirname } = require('node:path');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const root = resolve('src/webnext/features/leave');
const draft = { id: 'fictional-plan', status: 'planned', agentKey: 'fixture-staff', dates: ['2026-12-21'], daysCount: 1, year: 2026, letterText: 'Fictional letter' };
const ok = (data) => ({ isSuccess: true, data });
const closed = [{ holidayDate: '2026-12-21' }];
const link = '/dashboard/leave/requests/fictional-plan/edit';

function fixture(file, name, options = {}) {
  let now = options.now ?? '2026-12-17T18:00:00Z';
  let current = options.calendar ?? ok([]);
  let reload = options.onRefetch ?? (() => current);
  const writes = [];
  const cache = new Map();
  const states = [];
  const refs = [];
  let stateIndex = 0, refIndex = 0, reads = 0, downloads = 0;
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return +new Date(now); }
  }
  const node = (type, props) => ({ type, ...props });
  const request = { ...draft, ...options.request };
  const mutation = { mutate() { ++downloads; }, isPending: false };
  const load = (filePath) => {
    if (cache.has(filePath)) return cache.get(filePath);
    const exports = {};
    cache.set(filePath, exports);
    const stub = {
      react: {
        useState(value) { const n = stateIndex++; if (!(n in states)) states[n] = value; return [states[n], v => states[n] = v]; },
        useRef(value) { const n = refIndex++; return refs[n] ??= { current: value }; },
      },
      'react/jsx-runtime': { jsx: node, jsxs: node, Fragment: 'Fragment' },
      'next/link': { __esModule: true, default: 'Link' },
      'next/navigation': { useParams: () => ({ id: request.id }), useRouter: () => ({ push() {} }) },
      'lucide-react': new Proxy({}, { get: (_, k) => k }),
      '../../../auth/useSessionStore': { useSessionStore: fn => fn({ profile: { key: draft.agentKey } }) },
      '../../../shared/lib/format': { fmtLongDate: x => x },
    };
    const js = ts.transpile(readFileSync(filePath, 'utf8'), { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true });
    runInNewContext(js, { exports, Date: FixedDate, Intl, require(id) {
      if (id in stub) return stub[id];
      if (id.endsWith('/useLeaveRequests')) return {
        useSendPlannedLeave: () => ({ isPending: false, async mutateAsync(id) { writes.push(id); if (options.serverError) throw options.serverError; } }),
        useDeletePlannedLeave: () => mutation, useConfirmLeaveUsed: () => mutation,
        useLeaveRequest: () => ok(request), useLeaveRequestLogs: () => ok([]),
      };
      if (id.endsWith('/useLeaveHolidays')) return { useLeaveHolidays: () => ({ ...current, async refetch() { ++reads; current = await reload(); return current; } }) };
      if (id.endsWith('/useLeaveLetterPdf')) return { useDownloadLeaveLetterPdf: () => mutation };
      if (id.endsWith('.css')) return new Proxy({}, { get: (_, k) => k });
      if (id.startsWith('@/components') || id.endsWith('/StatusBadge')) return new Proxy({}, { get: (_, k) => k });
      for (const ext of ['.ts', '.tsx']) {
        const picked = resolve(dirname(filePath), id + ext);
        if (existsSync(picked)) return load(picked);
      }
      throw Error('Missing fixture module: ' + id);
    } });
    return exports;
  };
  return {
    render() { stateIndex = refIndex = 0; return traverse(load(resolve(root, file))[name]({ request })); },
    writes, downloads: () => downloads, reads: () => reads, setNow(v) { now = v; },
  };
}
function traverse(node) {
  if (Array.isArray(node)) return node.flatMap(traverse);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return traverse(node.type(node));
  return [node, ...traverse(node.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join(' ');
  return typeof node === 'string' ? node : node && typeof node === 'object' ? text(node.children) : '';
}
const send = (nodes) => nodes.find(n => ['Button','SubmitButton'].includes(n.type) && (n['aria-label'] === 'Send to Management now' || /Send now|Send to Management now/.test(text(n))));
const views = [
  ['components/LeaveBanners.tsx', 'DueSoonBanner'],
  ['components/PlannedRowActions.tsx', 'PlannedRowActions'],
  ['components/LeaveRequestRow.tsx', 'PlannedLeaveRow'],
  ['screens/LeaveRequestDetailScreen.tsx', 'LeaveRequestDetailScreen'],
];
for (const [file, name] of views) {
  test(name + ' sends only after a verified calendar read, once', async () => {
    const view = fixture(file, name);
    const button = send(view.render());
    assert.equal(button.disabled, false);
    await Promise.all([button.onClick(),button.onClick()]);
    assert.equal(view.reads(), 1);
    assert.deepEqual(view.writes, [draft.id]);
  });
  for (const options of [{ calendar: ok(closed) }, { now: '2026-12-22T00:01:00Z' }]) {
    test(name + ' offers Edit dates instead of Send for ' + (options.now ? 'expired leave' : 'a closure'), () => {
      const view = fixture(file, name, options);
      const nodes = view.render();
      assert.ok(nodes.some(n => n.href === link));
      assert.ok(nodes.some(n => n.role === 'status' && /saved/.test(text(n))));
      assert.equal(send(nodes), undefined);
      assert.deepEqual(view.writes, []);
      if (['PlannedLeaveRow', 'LeaveRequestDetailScreen'].includes(name)) {
        nodes.find(n => ['Button','SubmitButton'].includes(n.type) && /Leave request letter/.test(text(n))).onClick();
        assert.equal(view.downloads(), 1);
      }
    });
  }
  test(name + ' blocks calendar error and closes a calendar-change race at click', async () => {
    const offline = fixture(file, name, { calendar: { isError: true, isPaused: true } });
    assert.equal(send(offline.render()).disabled, true);
    const race = fixture(file, name, { onRefetch: () => ok(closed) });
    await send(race.render()).onClick();
    assert.equal(send(race.render()), undefined);
    assert.equal(race.reads(), 1);
    assert.deepEqual(race.writes, []);
  });
}
test('an open screen rechecks the Ghana day at click, not the device date', async () => {
  const view = fixture(...views[0], { now: '2026-12-21T23:59:59Z' });
  const old = send(view.render());
  assert.equal(old.disabled, false);
  view.setNow('2026-12-22T00:00:00Z');
  await old.onClick();
  assert.deepEqual(view.writes, []);
  assert.equal(send(view.render()), undefined);
});
test('database closure refusal explains what to do without discarding the draft', async () => {
  const view = fixture(...views[1], { serverError: { code: 'PLV01' } });
  await send(view.render()).onClick();
  const nodes = view.render();
  assert.equal(send(nodes), undefined);
  assert.ok(nodes.some(n => n.href === link));
  assert.ok(nodes.some(n => /A closure was added/.test(text(n))));
  assert.deepEqual(view.writes, [draft.id]);
});
