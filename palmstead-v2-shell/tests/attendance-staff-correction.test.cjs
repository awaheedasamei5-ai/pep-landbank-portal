const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const directory = 'src/webnext/features/attendance/lib/';
const screen = 'src/app/(main)/dashboard/attendance/corrections/_components/attendance-corrections-screen.tsx';
function load(file, deps = {}) {
  const exports = {};
  const source = ts.transpile(readFileSync(file, 'utf8'), {
    jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  });
  const ui = new Proxy({}, { get: (_, key) => key });
  runInNewContext(source, { exports, require: id => deps[id] ?? ui, Date, Intl });
  return exports;
}
const geo = load(directory + 'attendanceGeo.ts');
const correction = load(directory + 'attendanceCorrection.ts', { './attendanceGeo': geo });
const fixture = {
  id: 'log', workDate: '2026-12-17',
  signInAt: '2026-12-17T09:00:15Z', signOutAt: '2026-12-18T01:12:05Z',
};
const jsx = (type, props) => ({type, ...props});
function render({ field = 'sign_out_at', time = '01:15', reason = ' Fix checkout ', isPending = false, fail = false, manager = false, log = fixture, staffRequests = [], requestsError = false, requestsLoading = false, historyError = false } = {}) {
  const writes = [], edits = [], messages = [], retries = [];
  let index = 0;
  const initial = [field, time, reason, true, ''];
  const history = [{staffKey:'fixture', attendanceLogId:log?.id, status:'submitted', field, workDate:log?.workDate, originalValue:log?.signOutAt, proposedValue:'2026-12-18T01:15:00.000Z'}];
  const { AttendanceCorrectionsScreen } = load(screen, {
    'react/jsx-runtime': {jsx, jsxs: jsx},
    react: {useState: value => value === 'history' || value === 'queue' ? [value, () => {}] :
      [initial[index], ((i) => (v) => { edits.push([i, v]); if (i === 4) messages.push(v); })(index++)]},
    '@tanstack/react-query': {useQuery: () => ({data: new Map()})},
    '@/stores/auth/auth-store': {useAuthStore: cb => cb({profile: {key:'fixture', role:manager?'manager':'staff'}})},
    '@/webnext/features/attendance/lib/attendanceCorrection': correction,
    './use-attendance-corrections': {
      useSubmitCorrection: () => ({isPending, mutateAsync: async (value) => { writes.push(value); if (fail) throw Error('fixture'); }}),
      useAttendanceCorrections: () => ({data: manager ? history : requestsLoading ? undefined : staffRequests, isError:requestsError, isLoading:requestsLoading, refetch:()=>retries.push('requests')}),
      useMyRecentAttendance: () => ({data:log ? [log] : undefined,isError:historyError,refetch:()=>retries.push('history')}),
      useReviewCorrection: () => ({}),
    },
  });
  const expand = v => typeof v?.type === 'function' ? expand(v.type(v)) :
    Array.isArray(v) ? v.flatMap(expand) : v && typeof v === 'object' ? [v, ...expand(v.children)] : [v];
  const nodes = expand(AttendanceCorrectionsScreen());
  return { nodes, writes, edits, messages, retries, button:nodes.find(n=>n?.children==='Submit request' && typeof n.onClick==='function') };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('actual Staff request submits Ghana time on the existing overnight punch date', async () => {
  const result = render();
  assert.match(result.nodes.filter(v=>typeof v==='string').join(' ').replace(/ +/g, ' '), /Corrected time on 2026-12-18 \(Ghana time\)/);
  await result.button.onClick();
  assert.deepEqual(plain(result.writes), [{attendanceLogId:'log', field:'sign_out_at', originalValue:fixture.signOutAt, proposedValue:'2026-12-18T01:15:00.000Z', reason:'Fix checkout'}]);
  assert.ok(result.edits.some(([i,value]) => i===3 && value===false));
});

test('missing punches use the work date; malformed and incomplete requests do not submit', async () => {
  const missing = render({time:'17:30',log:{...fixture, signOutAt:null}});
  await missing.button.onClick();
  assert.equal(missing.writes[0].proposedValue,'2026-12-17T17:30:00.000Z');
  for (const options of [{time:'24:10'}, {reason:'  '}, {isPending:true}]) {
    const result = render(options);
    await result.button.onClick();
    assert.equal(result.writes.length,0);
    if (options.time) assert.match(result.messages.at(-1),/valid Ghana time/);
  }
});

test('an unsuccessful request keeps the dialog and entries open for retry', async () => {
  const result = render({fail:true});
  await result.button.onClick();
  assert.equal(result.writes.length,1);
  assert.match(result.messages.at(-1),/Your entries are still here/);
  assert.ok(result.edits.every(([i]) => i===4));
});

test('Management sees actual stored dates and Ghana times without rewriting older requests', () => {
  const result = render({manager:true});
  const text = result.nodes.filter(v=>typeof v==='string').join(' ').replace(/ +/g, ' ');
  assert.match(text,/Original: 2026-12-18 · 01:12/);
  assert.match(text,/Proposed: 2026-12-18 · 01:15/);
  assert.match(text,/\(Ghana time\)/);
  assert.equal(result.writes.length,0);
});

test('review buttons use one server decision and surface stale-record errors', async () => {
  const calls = [], refresh = [];
  let result = 'stale_punch';
  const { useReviewCorrection } = load(screen.replace('attendance-corrections-screen.tsx','use-attendance-corrections.ts'), {
    '@tanstack/react-query': {
      useMutation: config => config,
      useQueryClient: () => ({invalidateQueries: key => refresh.push(key.queryKey[0])}),
    },
    '@/lib/supabase.client': {requireSupabase: () => ({
      rpc: async (name, args) => { calls.push([name, args]); return {data:result}; },
    })},
  });
  const config = useReviewCorrection();
  const correction = {id:'correction',attendanceLogId:'log',field:'sign_out_at',
    originalValue:fixture.signOutAt,proposedValue:'2026-12-18T01:15:00.000Z'};
  await assert.rejects(config.mutationFn({correction,decision:'apply'}),/attendance time has changed/);
  assert.deepEqual(plain(calls), [['review_attendance_correction_snapshot',{
    p_request_id:'correction',p_log_id:'log',p_field:'sign_out_at',
    p_original:fixture.signOutAt,p_proposed:correction.proposedValue,p_decision:'apply',
  }]]);
  result = 'stale_request';
  await assert.rejects(config.mutationFn({correction,decision:'reject'}),/already reviewed/);
  await config.onSettled();
  assert.deepEqual(refresh,['attendanceCorrections','myRecentAttendance']);
  result = 'rejected';
  await config.mutationFn({correction,decision:'reject'});
});

const staffCorrection = {attendanceLogId:fixture.id,field:'sign_out_at',proposedValue:'2026-12-18T01:15:00.000Z'};
const screenText = nodes => nodes.filter(n=>typeof n==='string').join(' ').replace(/ +/g,' ');

test('Staff history shows latest applied or rejected status and its Ghana time', () => {
  for (const [status,label] of [['applied','Correction applied'], ['rejected','Correction rejected'], ['approved','Approved, not applied']]) {
    const result = render({staffRequests:[{...staffCorrection,status},{...staffCorrection,status:'applied',proposedValue:'2026-12-18T01:05:00.000Z'}]});
    assert.ok(screenText(result.nodes).includes(label));
    assert.match(screenText(result.nodes),/Requested clock-out *: 2026-12-18 · 01:15 \(Ghana time\)/);
    assert.doesNotMatch(screenText(result.nodes),/01:05/);
    assert.ok(result.button, 'a resolved request must not prevent a new one');
    assert.equal(result.writes.length,0);
  }
});

test('Staff history gives pending precedence and does not offer a second request', () => {
  const result = render({staffRequests:[{...staffCorrection,status:'rejected'},{...staffCorrection,status:'submitted'}]});
  assert.match(screenText(result.nodes),/Awaiting review/);
  assert.doesNotMatch(screenText(result.nodes),/Correction rejected|Request correction/);
  assert.equal(result.button,undefined);
});

test('Staff history does not mistake missing request data for no pending correction', () => {
  const pending = render({requestsLoading:true});
  assert.match(screenText(pending.nodes), /Checking your correction requests/);
  assert.equal(pending.button,undefined);
  const failed = render({requestsError:true,staffRequests:[{...staffCorrection,status:'applied'}]});
  assert.doesNotMatch(screenText(failed.nodes),/Correction applied|Request correction/);
  failed.nodes.find(n=>n?.children==='Retry requests'&&n.onClick).onClick();
  assert.deepEqual(failed.retries,['requests']);
  const history = render({log:null,historyError:true});
  assert.match(screenText(history.nodes),/Couldn't load your attendance history/);
  assert.doesNotMatch(screenText(history.nodes),/No attendance records yet/);
});
