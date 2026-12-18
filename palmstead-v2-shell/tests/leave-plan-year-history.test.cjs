const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const root = 'src/webnext/features/leave';
function load(file, deps, DateClass) {
  const exports = {};
  const script = ts.transpile(readFileSync(root+'/'+file,'utf8'), {
    target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  });
  runInNewContext(script, { exports, Date: DateClass, Intl, require(id) {
    if (!Object.hasOwn(deps,id)) throw Error('Unexpected module: '+id);
    return deps[id];
  } });
  return exports;
}
function render(year, at) {
  class GhanaFixtureClock extends Date {
    constructor(...values) { super(...(values.length ? values : [at])); }
  }
  const node = (type, props) => ({ type, ...props });
  const tag = (...names) => Object.fromEntries(names.map(name => [name,name]));
  const dates = load('lib/leavePlanningDates.ts', {}, GhanaFixtureClock);
  let dataReads = 0;
  const { LeavePlanScreen } = load('screens/LeavePlanScreen.tsx', {
    'react/jsx-runtime': {jsx:node,jsxs:node},
    'next/link': 'Link',
    'next/navigation': {useSearchParams: () => ({get:key => key==='year' ? year : null})},
    'lucide-react': tag('ArrowLeft','CalendarPlus','Clock3'),
    '@/components/page-header': tag('PageHeader'),
    '@/components/ui/button': tag('Button'),
    '@/components/ui/card': tag('Card','CardContent','CardHeader','CardTitle'),
    '../../../auth/useSessionStore': {useSessionStore: f=>f({profile:{key:'fictional'}})},
    '../lib/leavePlanningDates': dates,
    '../../manager/hooks/useConfigSettings': {useConfig:()=>({})},
    '../components/LeavePlanExport': tag('LeavePlanExport'),
    '../components/LeaveBalanceCard': tag('LeaveBalanceCard'),
    '../components/LeaveRequestRow': tag('PlannedLeaveRow'),
    '../hooks/useLeaveRequests': {useLeaveRequests:()=>{ dataReads++; return {isSuccess:true,data:[
      {id:'old',agentKey:'fictional',status:'planned',year:2026,dates:['2026-12-31']},
      {id:'new',agentKey:'fictional',status:'planned',year:2027,dates:['2027-01-04']},
    ]}; }},
    '../lib/leaveLogic': {},
  }, GhanaFixtureClock);
  const all = walk(LeavePlanScreen());
  return { all, dataReads, title:all.find(n=>n.type==='PageHeader')?.title,
    pdf:all.find(n=>n.type==='LeavePlanExport')?.year, links: all.filter(n=>n.type==='Link').map(n=>n.href) };
}
function walk(node) {
  if (Array.isArray(node)) return node.flatMap(walk);
  if (!node || typeof node!=='object') return [];
  if (typeof node.type==='function') return walk(node.type(node));
  return [node,...walk(node.action),...walk(node.children)];
}
const before = '2026-12-31T23:59:59Z', after = '2027-01-01T00:00:00Z';
test('an explicit 2026 bookmark becomes a 2026 history handoff at Ghana midnight, not a 2027 export', () => {
  const old=render('2026',before);
  assert.equal(old.title,'2026 annual leave plan');
  assert.equal(old.pdf,2026);
  assert.equal(old.all.find(n=>n.type==='PlannedLeaveRow')?.request.id,'old');
  const history=render('2026',after);
  assert.equal(history.title,'2026 leave history');
  assert.ok(history.links.includes('/dashboard/leave/requests?year=2026'));
  assert.ok(history.links.includes('/dashboard/leave/plan?year=2027'));
  assert.ok(history.links.every(href=>!href.includes('/requests/new')));
  assert.equal(history.pdf,undefined);
  assert.equal(history.dataReads,0);
});
test('explicit next/current, missing, malformed and unsupported future years preserve active planning', () => {
  for (const [year, at] of [['2027',before],['2027',after],[null,after],['2026x',after],['2099',after]]) {
    const active=render(year,at);
    assert.equal(active.title,'2027 annual leave plan');
    assert.equal(active.pdf,2027);
    assert.ok(active.links.some(href=>href.endsWith('month=0&year=2027')));
    assert.equal(active.all.find(n=>n.type==='PlannedLeaveRow')?.request.id,'new');
  }
});

test('the history link opens My Requests for that staff member and year only', () => {
  const href = render('2026', after).links.find(link => link.includes('/requests?year='));
  const params = new URL(href, 'https://fixture.invalid').searchParams;
  const node = (type, props) => ({type, ...props});
  const tag = (...names) => Object.fromEntries(names.map(name => [name,name]));
  const row = (id, year, agentKey, status) => ({id,year,agentKey,status,createdAt:`${year}-12-15`});
  const { LeaveRequestsScreen } = load('screens/LeaveRequestsScreen.tsx', {
    'react/jsx-runtime': {jsx:node,jsxs:node},
    'next/link': 'Link',
    'next/navigation': {useSearchParams: () => params, useRouter:()=>({})},
    'lucide-react': tag('ArrowLeft'),
    '@/components/page-header': tag('PageHeader'),
    '@/components/ui/button': tag('Button'),
    '@/components/ui/card': tag('Card','CardContent'),
    '@/components/ui/select': tag('Select','SelectContent','SelectItem','SelectTrigger','SelectValue'),
    '../../../auth/useSessionStore': {useSessionStore: f=>f({profile:{key:'fictional'}})},
    '../hooks/useLeaveRequests': {useLeaveRequests:()=>({isSuccess:true,data:[
      row('old-draft',2026,'fictional','planned'),
      row('old-approved',2026,'fictional','approved'),
      row('next-year',2027,'fictional','planned'),
      row('another-staff',2026,'someone-else','approved'),
    ]})},
    '../components/LeaveRequestsDataTable': tag('LeaveRequestsDataTable'),
    '../components/PlannedRowActions': tag('PlannedRowActions'),
  }, Date);
  const table=walk(LeaveRequestsScreen()).find(n=>n.type==='LeaveRequestsDataTable');
  assert.equal(Array.from(table.requests, row=>row.id).join(','), 'old-draft,old-approved');
});
