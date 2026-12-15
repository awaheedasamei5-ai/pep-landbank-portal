import assert from 'node:assert/strict';
import test from 'node:test';
import { ghanaBusinessDay, watchGhanaBusinessDay } from '../src/webnext/shared/lib/ghanaDayClock.ts';
import { homeUpcomingVisitsWindow, isUpcomingRegisterVisit } from '../src/webnext/features/site-visits/lib/upcomingVisitWindow.ts';

function clock(initial) {
  let time=Date.parse(initial), tick=0;
  const timers=new Map(), page=new EventTarget(), browser=new EventTarget(), days=[];
  page.visibilityState='visible';
  browser.setTimeout=(callback,delay)=>{timers.set(++tick,{callback,delay});return tick};
  browser.clearTimeout=id=>timers.delete(id);
  const dispose=watchGhanaBusinessDay(day=>days.push(day),browser,page,()=>new Date(time));
  return { timers, page, browser, days, dispose, setTime:t=>{time=Date.parse(t)} };
}

test('an open register crosses the Ghana year boundary and admits the new seventh day',()=>{
  const c=clock('2026-12-31T23:59:59.000Z');
  assert.equal([...c.timers.values()][0].delay,1000);
  assert.deepEqual(homeUpcomingVisitsWindow(c.days.at(-1)),{start:'2026-12-31',until:'2027-01-06'});
  c.setTime('2027-01-01T00:00:00.000Z');
  [...c.timers.values()][0].callback();
  const day=c.days.at(-1), window={...homeUpcomingVisitsWindow(day),staffKey:'fictional-agent'};
  assert.deepEqual(window,{start:'2027-01-01',until:'2027-01-07',staffKey:'fictional-agent'});
  const visit={visitDate:'2027-01-07',agentKey:'fictional-agent',attended:null,deletedAt:null};
  assert.equal(isUpcomingRegisterVisit(visit,day,window),true);
  assert.equal(isUpcomingRegisterVisit({...visit,visitDate:'2026-12-31'},day,window),false);
  assert.equal(isUpcomingRegisterVisit({...visit,agentKey:'different-agent'},day,window),false);
  assert.equal(c.timers.size,1);
  c.dispose();
});

for (const event of ['visibilitychange','focus','pageshow']) {
  test('a sleeping handset refreshes the Ghana day on '+event,()=>{
    const c=clock('2026-12-31T22:00:00.000Z');
    c.page.visibilityState='hidden';
    c.page.dispatchEvent(new Event('visibilitychange'));
    assert.equal(c.timers.size,0);
    c.setTime('2027-01-02T10:00:00+13:00');
    c.page.visibilityState='visible';
    (event==='visibilitychange'?c.page:c.browser).dispatchEvent(new Event(event));
    assert.equal(c.days.at(-1),'2027-01-01');
    assert.equal(c.timers.size,1);
    c.dispose();
    const readCount=c.days.length;
    c.browser.dispatchEvent(new Event('focus'));
    c.page.dispatchEvent(new Event('visibilitychange'));
    c.browser.dispatchEvent(new Event('pageshow'));
    assert.equal(c.days.length,readCount);
    assert.equal(c.timers.size,0);
  });
}
test('a device west of Ghana uses the Ghana day instead of its own date',()=>{
  assert.equal(ghanaBusinessDay(new Date('2026-12-31T17:01:00-07:00')),'2027-01-01');
});
