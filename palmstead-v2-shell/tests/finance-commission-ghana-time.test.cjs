const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const { jsPDF } = require('jspdf');

const root = 'src/app/(main)/dashboard/finance/_components/';
const attendance = 'src/webnext/features/attendance/';
function load(file, deps, globals = {}) {
  const exports = {};
  runInNewContext(ts.transpile(readFileSync(file, 'utf8'), {
    jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }), { exports, require: id => deps[id] ?? new Proxy({}, { get: (_, key) => key }), ...globals });
  return exports;
}
const tag = (type, props) => ({ type, ...props });
const walk = value => Array.isArray(value) ? value.flatMap(walk) : value && typeof value === 'object' ? [value, ...walk(value.children)] : [];
const row = { agent_key: 'fixture', agent_name: 'Fictional Agent', personal: 1200.25, pool_share: 300.50, total: 1500.75,
  is_pool_eligible: true, pool_total: 600.99, eligible_count: 2 };
const config = { companyName: 'Fictional Company', bankName: '', bankAccountName: '', bankAccountNumber: '', bankBranch: '', bankSwiftCode: '', logoImage: null };

function fixture(instant, role = 'manager') {
  let utc = Date.parse(instant), index = 0, effect, cleanup, timer, latestQuery, logoAdvance;
  const states = [], generated = [], logs = [], calls = [];
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [utc])); }
    static now() { return utc; }
  }
  const events = () => {
    const handlers = new Map();
    return { handlers, addEventListener: (name, fn) => handlers.set(name, fn), removeEventListener: name => handlers.delete(name) };
  };
  const document = Object.assign(events(), { visibilityState: 'visible' });
  const window = Object.assign(events(), { setTimeout: (fn, delay) => { timer = { fn, delay }; return 1; }, clearTimeout: () => { timer = undefined; } });
  const react = {
    useState(initial) {
      const slot = index++;
      if (!(slot in states)) states[slot] = typeof initial === 'function' ? initial() : initial;
      return [states[slot], value => { states[slot] = typeof value === 'function' ? value(states[slot]) : value; }];
    },
    useMemo: fn => fn(),
    useEffect(fn) { if (!cleanup) effect = fn; },
  };
  const globals = { Date: FakeDate };
  const leave = load(attendance + 'lib/siteVisitAttendanceLeave.ts', {}, globals);
  const clock = load(attendance + 'hooks/useGhanaAttendanceDay.ts',
    { react, '../lib/siteVisitAttendanceLeave': leave }, { ...globals, document, window });
  const format = load('src/lib/palmstead/format.ts', {}, globals);
  const pdf = load('src/webnext/shared/lib/pdfReport.ts', {}, globals);
  const backend = { rpc: async (name, args) => { calls.push({ name, args: { ...args } }); return { data: [row], error: null }; } };
  const hooks = load(root + 'use-finance-commission.ts', {
    '@tanstack/react-query': {
      useQuery(options) {
        if (options.queryKey[0] === 'commission-breakdown') {
          latestQuery = options;
          return { data: [{ agentKey: row.agent_key, agentName: row.agent_name, personal: row.personal, poolShare: row.pool_share,
            total: row.total, isPoolEligible: row.is_pool_eligible, poolTotal: row.pool_total, eligibleCount: row.eligible_count }], isLoading: false };
        }
        return { data: config };
      },
    },
    '@/lib/supabase.client': { requireSupabase: () => backend },
  }, globals);
  const panel = load(root + 'commission-panel.tsx', {
    react,
    'react/jsx-runtime': { jsx: tag, jsxs: tag },
    '@/lib/palmstead/format': format,
    '@/webnext/features/attendance/hooks/useGhanaAttendanceDay': clock,
    '@/webnext/shared/lib/image': { loadImageAsDataUri: async () => { if (logoAdvance) utc = logoAdvance; return null; } },
    '@/webnext/shared/lib/pdfSignature': { pdfStampSignature() { throw new Error('No signature in fixture'); } },
    '@/webnext/shared/lib/pdfReport': pdf,
    '@/stores/auth/auth-store': { useAuthStore: pick => pick({ profile: { role, key: 'fixture', name: 'Fictional Manager' } }) },
    '@/webnext/shared/hooks/useLogDownload': { useLogDownload: () => (filename, kind) => logs.push({ filename, kind }) },
    './use-finance-commission': hooks,
    jspdf: { jsPDF: function(...args) { const doc = new jsPDF(...args); doc.save = filename => generated.push({ filename, pdf: doc.output() }); return doc; } },
  }, globals);
  function render() {
    index = 0;
    const element = walk(panel.CommissionPanel()).find(e => typeof e.type === 'function' && e.type.name === 'AutomatedCommissionPanel');
    assert.ok(element);
    const tree = walk(element.type(element));
    if (!cleanup && effect) cleanup = effect();
    return tree;
  }
  function arrow(label) { const button = render().find(e => e.type === 'Button' && e.children?.type === label); assert.ok(button); return button; }
  return {
    render, calls, generated, logs, arrow,
    month() { render(); return latestQuery.queryKey[1]; },
    query() { render(); return latestQuery.queryFn(); },
    next() { arrow('ChevronRight').onClick(); },
    prev() { arrow('ChevronLeft').onClick(); },
    wake(iso, kind = 'focus') { utc = Date.parse(iso); if (kind === 'timer') timer?.fn(); else window.handlers.get(kind)?.(); },
    logoCrossesMidnight(iso) { logoAdvance = Date.parse(iso); },
    text(value) { return render().some(e => e.children === value || (Array.isArray(e.children) && e.children.join('') === value)); },
    download() {
      const button = render().find(e => e.type === 'Button' && Array.isArray(e.children) && e.children.includes('Download report'));
      assert.ok(button);
      return button.onClick();
    },
    dispose() { cleanup?.(); assert.equal(window.handlers.size, 0); assert.equal(document.handlers.size, 0); },
  };
}

for (const zone of ['Africa/Accra', 'America/New_York', 'Pacific/Auckland']) {
  test('Commission opens Ghana previous month and exports matching Ghana dates in ' + zone, async () => {
    const original = process.env.TZ;
    process.env.TZ = zone;
    try {
      for (const [instant, month, payable, header, footer] of [
        ['2026-12-31T23:55:00Z', '2026-11', '2026-12-15', '31/12/2026', '31 Dec 2026, 23:55'],
        ['2027-01-01T00:05:00Z', '2026-12', '2027-01-15', '01/01/2027', '01 Jan 2027, 00:05'],
      ]) {
        const f = fixture(instant);
        assert.equal(f.month(), month);
        assert.equal(f.arrow('ChevronRight').disabled, true);
        assert.equal(f.text('Payable ' + payable), true);
        await f.query();
        assert.deepEqual(f.calls[0], { name: 'get_commission_breakdown', args: { p_month: month, p_agent_key: null } });
        await f.download();
        const saved = f.generated[0];
        assert.equal(saved.filename, 'Commission_' + month + '.pdf');
        assert.ok(saved.pdf.includes('(' + header + ') Tj'), 'Ghana header date');
        assert.ok(saved.pdf.includes(footer), 'Ghana generated footer');
        assert.ok(saved.pdf.includes(payable));
        assert.ok(saved.pdf.includes('GHS 1,500.75'));
        assert.deepEqual(f.logs, [{ filename: saved.filename, kind: 'pdf' }]);
        f.dispose();
      }
    } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
  });
}

test('midnight updates only forward limit; selected historical report remains until explicit navigation', async () => {
  const f = fixture('2026-12-31T23:55:00Z');
  assert.equal(f.month(), '2026-11');
  f.prev();
  assert.equal(f.month(), '2026-10');
  f.wake('2027-01-01T00:05:00Z', 'timer');
  assert.equal(f.month(), '2026-10');
  assert.equal(f.arrow('ChevronRight').disabled, false);
  f.next(); f.next();
  assert.equal(f.month(), '2026-12');
  assert.equal(f.arrow('ChevronRight').disabled, true);
  f.next();
  assert.equal(f.month(), '2026-12', 'late repeated tap cannot overshoot Ghana closed month');
  f.wake('2027-02-01T00:15:00Z', 'focus');
  assert.equal(f.month(), '2026-12');
  f.next();
  assert.equal(f.month(), '2027-01');
  f.dispose();
});

test('one generated instant is shared by PDF header and footer even if logo preparation crosses midnight', async () => {
  const original = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    const f = fixture('2026-12-31T23:55:00Z');
    f.logoCrossesMidnight('2027-01-01T00:05:00Z');
    await f.download();
    const saved = f.generated[0];
    assert.equal(saved.filename, 'Commission_2026-11.pdf');
    assert.ok(saved.pdf.includes('(01/01/2027) Tj'));
    assert.ok(saved.pdf.includes('01 Jan 2027, 00:05'));
    assert.ok(saved.pdf.includes('2026-12-15'));
    f.dispose();
  } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
});

test('staff reads same Ghana-selected month and cannot download the management sign-off report', async () => {
  const f = fixture('2027-01-01T00:05:00Z', 'agent');
  assert.equal(f.month(), '2026-12');
  await f.query();
  assert.equal(f.calls[0].args.p_month, '2026-12');
  assert.equal(f.render().some(e => e.type === 'Button' && Array.isArray(e.children) && e.children.includes('Download report')), false);
  f.dispose();
});
