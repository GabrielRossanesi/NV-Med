import assert from 'node:assert/strict';
import test from 'node:test';
import { portalApprovalAction, shiftApprovalLabels } from '../src/lib/shiftApproval.ts';
import { dashboardAgenda } from '../src/lib/dashboardOverview.ts';
import { attendanceGroup, matchesAttendance, latestMovements } from '../src/lib/attendanceDay.ts';

test('the pending list requires ownership and revision and preserves later acknowledgement', () => {
  const shift = { assigned_to_me: true, status: 'pending', approval_source: 'pending', approval_revision: 0 };
  assert.equal(portalApprovalAction(shift), 'pending');
  for (const changes of [{assigned_to_me:false}, {status:'cancelled'}, {status:'open'}, {approval_revision:null}, {approval_source:'doctor'}]) {
    assert.equal(portalApprovalAction({...shift, ...changes}), null);
  }
  for (const approval_source of ['administrative','legacy','automatic']) {
    assert.equal(portalApprovalAction({...shift,status:'confirmed',approval_source}), 'optional');
  }
  assert.equal(new Set(Object.values(shiftApprovalLabels)).size, 5);
});

test('a confirmed segment does not clear the other doctor in the same post', () => {
  const day = '2026-12-21';
  const first = {id:'a',doctorId:'1',date:day,status:'pending',approvalSource:'pending',coveragePost:{id:'post'}};
  const second = {...first,id:'b',doctorId:'2',status:'confirmed',approvalSource:'administrative'};
  const list = [first,second,{...first,id:'c',status:'cancelled'},{...first,id:'d',doctorId:null}];
  assert.deepEqual(dashboardAgenda(list, day, day, false, true), [first]);
  assert.deepEqual(dashboardAgenda(list, day, day, false), [second]);
});

test('attendance groups use recorded events, end and policy flags independently', () => {
  const info = { requests: [{ status: 'pending', kind: 'check_in' }], events: [], status: 'awaiting_in' };
  const row = {info};
  assert.equal(attendanceGroup(row),'waiting');
  assert.equal(matchesAttendance(row,'late'),false);
  assert.equal(matchesAttendance(row,'review'),true);
  info.status='late';
  assert.equal(matchesAttendance(row,'late'),true);
  info.events.push({kind:'check_in',at:'2026-12-20T23:55:00-04:00',result:'manual_approved'});
  info.status='manual';
  info.manual=true;
  assert.equal(attendanceGroup(row),'working');
  assert.equal(matchesAttendance(row,'manual'),true);
  assert.equal(attendanceGroup({...row,ended:true}),'closed');
  info.events.push({kind:'check_out',at:'2026-12-21T04:30:00Z'});
  assert.equal(attendanceGroup(row),'closed');
  assert.deepEqual(latestMovements([row]).map(item=>item.event.kind),['check_out','check_in']);
});
