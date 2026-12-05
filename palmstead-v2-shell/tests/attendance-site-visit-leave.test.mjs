import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSiteVisitAwareRegister, classifyAttendanceDay, readSiteVisitLeaveWindows } from '../src/webnext/features/attendance/lib/siteVisitAttendanceLeave.ts';

const example = {staff_id:'immutable-a',staff_key:'a',staff_name:'Fictional A',leave_date:'2026-12-03'};
const record = {id:'record-a',staff_key:'a',staff_name:'Fictional A',work_date:example.leave_date,sign_in_at:'2026-12-03T08:00:00Z'};
const recordedOnly = {...record,id:'record-b',staff_key:'b',staff_name:'Fictional B'};

test('approved Site Visit leave is not absence, including future calendar days', () => {
  const day = {isFuture:false,isWorkday:true,isOnLeave:false,isOnSiteVisitLeave:true,hasCheckIn:false,isLate:false};
  assert.equal(classifyAttendanceDay(day),'siteVisitLeave');
  assert.equal(classifyAttendanceDay({...day,isFuture:true}),'siteVisitLeave');
  assert.equal(classifyAttendanceDay({...day,isOnSiteVisitLeave:false}),'absent');
  assert.equal(classifyAttendanceDay({...day,isOnSiteVisitLeave:false,isOnLeave:true}),'leave');
});

test('register shows one approved leave per staff/day without an invented punch', () => {
  const expected = buildSiteVisitAwareRegister([recordedOnly],[example]);
  assert.equal(expected.length,2);
  assert.equal(expected.find(x=>x.leave).record,null);
  assert.equal(expected.find(x=>x.record).leave,null);
  const withPunch = buildSiteVisitAwareRegister([recordedOnly,record],[example]);
  assert.equal(withPunch.length,2);
  assert.equal(withPunch.find(x=>x.leave).record.sign_in_at,record.sign_in_at);
});

test('long windows and lower hosted page limits cannot silently drop leave rows', async () => {
  const calls=[];
  const days=await readSiteVisitLeaveWindows('2025-01-01','2026-01-03',(from,to,a,b)=>{
    calls.push({from,to,a,b});
    if(from==='2025-01-01') return Promise.resolve({data:[{...example,leave_date:`2025-02-0${a+1}`}],count:2,error:null});
    return Promise.resolve({data:[],count:0,error:null});
  });
  assert.equal(days.length,2);
  assert.deepEqual(calls,[
    {from:'2025-01-01',to:'2026-01-01',a:0,b:499},
    {from:'2025-01-01',to:'2026-01-01',a:1,b:500},
    {from:'2026-01-02',to:'2026-01-03',a:0,b:499},
  ]);
  await assert.rejects(readSiteVisitLeaveWindows('2025-01-01','2025-01-01',async()=>({data:[],count:null,error:null})),/incomplete/);
  await assert.rejects(readSiteVisitLeaveWindows('2025-01-01','2025-01-01',async()=>({data:[],count:2,error:null})),/incomplete/);
  await assert.rejects(readSiteVisitLeaveWindows('2025-01-01','2025-01-01',async()=>({data:[example],count:2,error:null})),/changed/);
  await assert.rejects(readSiteVisitLeaveWindows('2025-01-01','2025-01-01',async()=>({data:null,count:null,error:{message:'fictional read failed'}})),/fictional read failed/);
});
