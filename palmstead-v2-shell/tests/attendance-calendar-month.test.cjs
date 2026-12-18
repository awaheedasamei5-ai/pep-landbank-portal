const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const root = 'src/webnext/features/attendance/';
function load(file, deps = {}, globals = {}) {
  const exports = {};
  const code = ts.transpile(readFileSync(root + file, 'utf8'), {
    jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  });
  runInNewContext(code, { exports, require: id => deps[id], ...globals });
  return exports;
}
const geo = load('lib/attendanceGeo.ts');
const leave = load('lib/siteVisitAttendanceLeave.ts');
const timing = load('lib/attendanceTiming.ts', { './attendanceGeo': geo });
const jsx = (type, props, key) => ({ type, ...props, key });
const runtime = { jsx, jsxs: jsx };

function simulateMonth(initial) {
  let now = Date.parse(initial), current, effect, installed = false, cleanup, timer, nextId = 0, queryOptions;
  class TestDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  function events() {
    const handlers = new Map();
    return { handlers,
      addEventListener: (name, fn) => handlers.set(name, fn),
      removeEventListener: (name, fn) => { if (handlers.get(name) === fn) handlers.delete(name); },
    };
  }
  const document = Object.assign(events(), { visibilityState:'visible' });
  const window = Object.assign(events(), {
    setTimeout: (fn, delay) => { timer = {fn, delay, id:++nextId}; return nextId; },
    clearTimeout: id => { if (timer?.id === id) timer = undefined; },
  });
  const { useGhanaAttendanceDay } = load('hooks/useGhanaAttendanceDay.ts', {
    react: {
      useState: init => { current ??= init(); return [current, value => { current = value; }]; },
      useEffect: fn => { if (!installed) effect = fn; },
    },
    '../lib/siteVisitAttendanceLeave': leave,
  }, { Date:TestDate, document, window });
  const { useAttendanceMonth } = load('hooks/useAttendanceMonth.ts', {
    react: { useMemo: fn => fn() },
    './useGhanaAttendanceDay': { useGhanaAttendanceDay },
    './useAttendanceTimingPolicies': { useAttendanceTimingPolicies: () => ({}) },
    '../lib/attendanceTiming': timing,
    '../../../auth/useSessionStore': { useSessionStore: pick => pick({profile:{key:'fixture'},demoMode:false}) },
    '../lib/attendanceGeo': geo,
    '../lib/siteVisitAttendanceLeave': leave,
    '../lib/loadSiteVisitAttendanceLeave': {
      loadSiteVisitAttendanceLeave: (...args) => args,
    },
    '@tanstack/react-query': { useQuery: opts => {
      queryOptions.push(opts);
      if (opts.queryKey[0] === 'leaveRequests') return { data: opts.queryKey[3] === '2026-12' ? ['2026-12-31'] : [] };
      return {};
    } },
  }, { Date:TestDate, document, window });
  return {
    render(offset = 0) {
      queryOptions = [];
      const result = useAttendanceMonth(offset);
      if (!installed) { installed = true; cleanup = effect?.(); }
      return { result, queryOptions };
    },
    advance: iso => { now = Date.parse(iso); },
    resume: () => document.handlers.get('visibilitychange')?.(),
    runTimer: () => timer?.fn(),
    timerDelay: () => timer?.delay,
    dispose: () => { cleanup?.(); assert.equal(document.handlers.size,0); assert.equal(window.handlers.size,0); assert.equal(timer,undefined); },
  };
}

test('an open calendar moves from December to January at Ghana midnight and on resume', () => {
  const simulation = simulateMonth('2026-12-31T23:59:59.950Z');
  const { result:first, queryOptions:before } = simulation.render();
  assert.equal(first.monthKey,'2026-12');
  assert.equal(first.monthStart.toISOString(),'2026-12-01T00:00:00.000Z');
  assert.equal(first.cells.at(-1).date,'2026-12-31');
  assert.equal(first.cells.at(-1).isOnLeave,true);
  assert.equal(first.stats.leaveDaysCount,1);
  assert.equal(simulation.timerDelay(),50);
  assert.deepEqual(before.find(q=>q.queryKey[0]==='attendanceSiteVisitLeave').queryFn(),['2026-12-01','2026-12-31','fixture']);
  simulation.advance('2027-01-01T00:00:00.000Z');
  simulation.runTimer();
  const { result:after, queryOptions:jan } = simulation.render();
  assert.equal(after.monthKey,'2027-01');
  assert.equal(after.cells[0].isFuture,false);
  assert.equal(after.cells[0].isWorkday,true,'Friday in Ghana');
  assert.equal(after.cells[1].isFuture,true);
  assert.deepEqual(jan.find(q=>q.queryKey[0]==='attendanceSiteVisitLeave').queryFn(),['2027-01-01','2027-01-31','fixture']);
  simulation.advance('2027-02-01T00:00:00.000Z');
  simulation.resume(); // Simulate a suspended tab whose midnight timer did not run.
  const { result:resumed } = simulation.render();
  assert.equal(resumed.monthKey,'2027-02');
  assert.equal(resumed.cells.length,28);
  assert.equal(resumed.cells[0].isWorkday,true,'Monday in Ghana');
  assert.equal(simulation.render(-1).result.monthKey,'2027-01');
  simulation.dispose();
});

test('calendar admits last-day leave and hands off date-only bounds across a year change', () => {
  const { AttendanceCalendar } = load('components/AttendanceCalendar.tsx', {
    react: { useState: () => ['',()=>{}] }, 'react/jsx-runtime': runtime,
    '@/components/mini-event-calendar': { MiniEventCalendar: 'Calendar' },
    '../lib/siteVisitAttendanceLeave': leave,
  });
  const simulation = simulateMonth('2026-12-31T23:59:50Z');
  const tree = AttendanceCalendar({cells:simulation.render().result.cells});
  const [calendar] = tree.children;
  assert.equal(calendar.initialDate,'2026-12-01');
  assert.equal(calendar.validRange.start,'2026-12-01');
  assert.equal(calendar.validRange.end,'2027-01-01');
  const finalDay = calendar.events.find(event=>event.start==='2026-12-31');
  assert.equal(finalDay?.allDay,true);
  assert.equal(finalDay?.color,'var(--primary)');
  simulation.dispose();
});
