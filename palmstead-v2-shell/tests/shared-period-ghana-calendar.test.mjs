import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { inPeriodRange, usePeriodFilter } from '../src/webnext/shared/lib/periodFilter.ts';

test('all shared period seeds follow the same Ghana day over a year boundary', t => {
  const previous = process.env.TZ;
  let result;
  const Probe = ({range}) => { result = usePeriodFilter(range); return React.createElement('span', null, result.label); };
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-31T23:55:00Z')});
  try {
    for(const timezone of ['Africa/Accra','America/Los_Angeles','Pacific/Auckland']) {
      process.env.TZ=timezone;
      for(const [instant,day] of [['2026-12-31T23:55:00Z','2026-12-31'],['2027-01-01T00:05:00Z','2027-01-01'],['2028-02-29T07:00:00Z','2028-02-29']]){
        t.mock.timers.setTime(Date.parse(instant));
        renderToStaticMarkup(React.createElement(Probe));
        const month=day.slice(0,7);
        assert.equal(result.mode,'month');
        assert.equal(result.dayKey,day);assert.equal(result.monthKey,month);assert.equal(result.yearKey,day.slice(0,4));
        assert.equal(result.customFrom,month+'-01');assert.equal(result.customTo,day);
        assert.deepEqual(result.range,{from:month+'-01',to:month+(month.endsWith('-02')?'-29':'-31')});
        assert.equal(inPeriodRange(day,result.range),true);
        assert.equal(result.isThisMonth,true);
        const exact={from:'2026-05-01',to:'2026-05-09'};
        renderToStaticMarkup(React.createElement(Probe,{range:exact}));
        assert.equal(result.mode,'custom');assert.deepEqual(result.range,exact);
      }
    }
  } finally {t.mock.timers.reset();if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});
