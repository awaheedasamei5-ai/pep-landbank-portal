const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { createRequire } = require('node:module');
const ts = require('typescript');

const modules = new Map();
function load(file) {
  if (modules.has(file)) return modules.get(file).exports;
  const local = { exports: {} };
  modules.set(file, local);
  const raw = readFileSync(file, 'utf8');
  const { outputText } = ts.transpileModule(raw, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  const nodeRequire = createRequire(file);
  const req = id => id.startsWith('.') ? load(resolve(dirname(file), id + '.ts')) : nodeRequire(id);
  new Function('module','exports','require',outputText)(local, local.exports, req);
  return local.exports;
}
const { monthlyLeavePlan, createLeavePlanPdf } = load(resolve('src/webnext/features/leave/reports/leavePlanPdf.ts'));
const personal = { kind: 'personal', key: 'a', name: 'Fictional Staff' };
const team = { kind: 'team' };
const row = (day, status = 'planned', extra = {}) => ({ status, agentKey: 'a', agentName: personal.name, dates: [day], ...extra });
const records = [
  row('2026-12-14'), row('2026-12-17'), row('2026-12-21'), row('2026-12-22'), row('2026-12-24','approved'),
  row('2026-12-29','pending'), row('2026-12-30','planned',{agentKey:'b',agentName:'Other private draft'}),
  row('2026-12-31','approved',{isEmergency:true}),
];
const closures = [{ holidayDate: '2026-12-22' }];
const statuses = (rows) => rows.map(r => [r.dates[0], r.status]);

test('personal exports distinguish expired, current, closure-held and approved leave', () => {
  assert.deepEqual(statuses(monthlyLeavePlan(records, closures, 2026, personal, '2026-12-17')[11].rows), [
    ['2026-12-14','Start date passed'],['2026-12-17','Planned'],['2026-12-21','Planned'],
    ['2026-12-22','Dates need review'],['2026-12-24','Approved'],['2026-12-29','Awaiting approval'],
  ]);
});

test('team scope still hides drafts, emergencies and closure-held pending requests', () => {
  const all = [...records,row('2026-12-22','pending')];
  assert.deepEqual(statuses(monthlyLeavePlan(all, closures, 2026, team, '2026-12-17')[11].rows), [
    ['2026-12-24','Approved'],['2026-12-29','Awaiting approval'],
  ]);
});

test('dates before the selected year still determine whether a cross-year draft is past', () => {
  const records = [row('2027-01-04','planned',{dates:['2027-01-04','2026-12-31']})];
  assert.deepEqual(statuses(monthlyLeavePlan(records,[],2027,personal,'2027-01-01')[0].rows), [['2027-01-04','Start date passed']]);
});

test('personal and team render real multi-page PDFs using the export fonts', () => {
  const font = f => readFileSync('public/fonts/'+f).toString('base64');
  const fonts = { regular: font('DejaVuSans-Dossier.ttf'), bold: font('DejaVuSans-Receipt-Bold.ttf') };
  for (const scope of [personal,team]) {
    const doc = createLeavePlanPdf(records,closures,2026,scope,fonts,new Date('2026-12-17T00:00:00Z'));
    assert.ok(doc.getNumberOfPages() >= 2);
    const data = Buffer.from(doc.output('arraybuffer'));
    assert.match(data.subarray(0,8).toString(), /^%PDF-/);
    if (process.env.PALMSTEAD_LEAVE_FIXTURE_EXPORT) {
      const destination = resolve(process.env.PALMSTEAD_LEAVE_FIXTURE_EXPORT);
      assert.match(destination,/^\/tmp\/palmstead-leave-pdf-output-[a-zA-Z0-9]+$/);
      require('node:fs').writeFileSync(resolve(destination,scope.kind+'.pdf'),data);
    }
  }
});
