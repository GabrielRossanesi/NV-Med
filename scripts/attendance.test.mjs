import assert from 'node:assert/strict';
import test from 'node:test';
import { attendanceDuration, attendanceTime, requestShiftLocation } from '../src/lib/shiftAttendance.ts';
import { formatDoctorPhoneInput, normalizeDoctorPhone } from '../src/lib/doctorPhone.ts';
import { attendanceCsv, attendanceWorkbook } from '../src/lib/attendanceReportExport.ts';
import { workspacePlan } from '../src/lib/workspaceScope.ts';

test('WhatsApp accepts Brazilian local phones and explicit international dialing codes', () => {
  assert.equal(normalizeDoctorPhone('(11) 98765-4321'),'5511987654321');
  assert.equal(normalizeDoctorPhone('+55 (11) 3210-9876'),'551132109876');
  assert.equal(normalizeDoctorPhone('0044 20 7946 0123'),'442079460123');
  assert.equal(formatDoctorPhoneInput('+5511987654321'),'+55 (11) 98765-4321');
  assert.equal(formatDoctorPhoneInput('+44 20 7946 0123'),'+442079460123');
  assert.equal(normalizeDoctorPhone('5511987654321'),'5511987654321');
  assert.equal(normalizeDoctorPhone('+55 0000'),undefined);
  assert.equal(normalizeDoctorPhone('11 98765-4321 ramal 9'),undefined);
  assert.equal(normalizeDoctorPhone(''),undefined);
});

test('GPS handles permission, timeout and unavailable location and requests a fresh position', async () => {
  for (const [code, message] of [[1,/recusada/],[2,/indisponível/],[3,/demorou/]]) {
    await assert.rejects(requestShiftLocation({ getCurrentPosition(_, fail) { fail({ code }); } },true),message);
  }
  const position={ latitude:-3.10, longitude:-60.03, accuracy:12 };
  const captured = await requestShiftLocation({ getCurrentPosition(good,_, opts) {
    assert.equal(opts.maximumAge,0);
    assert.equal(opts.enableHighAccuracy,true);
    good({ coords:position });
  } },true);
  assert.deepEqual(captured,position);
});

test('presence report keeps shift timezone, makes differences readable and omits exact coordinates', async () => {
  const row={ id:'one',date:'2027-02-15',doctor_name:'=Nome sintético',unit_name:'Unidade sintética',
    start_time:'19:00',end_time:'01:00',info:{ planned_min:360, recorded_min:345, status:'manual', time_zone:'America/Manaus',
      starts_at:'2027-02-15T23:00:00Z',ends_at:'2027-02-16T05:00:00Z',
      events:[{ kind:'check_in', at:'2027-02-15T23:15:00Z', result:'inside_perimeter', latitude:-3.141592, delta_min:15 },
        { kind:'check_out', at:'2027-02-16T05:00:00Z', result:'manual_approved', justification:'Falha no GPS' }] } };
  const csv=attendanceCsv([row]);
  assert.match(csv,/\uFEFF/);
  assert.ok(csv.includes("'=Nome sintético"));
  assert.match(csv,/19:15/);
  assert.match(csv,/01:00/);
  assert.match(csv,/Falha no GPS/);
  assert.doesNotMatch(csv,/3\.141592|Latitude|Longitude/);
  assert.deepEqual((await attendanceWorkbook([row])).subarray(0,2),Buffer.from('PK'));
  assert.equal(attendanceDuration(-75),'−1h 15min');
  assert.match(attendanceTime(row.info.ends_at,'America/Manaus'),/01:00/);
});

test('attendance report loads only operational catalogs from the workspace', () => {
  const plan=workspacePlan('/escala/presenca',new URLSearchParams(),'company');
  assert.equal(plan.doctors,true);
  assert.equal(plan.units,true);
  assert.equal(plan.sectors,true);
  assert.equal(plan.shifts,false);
  assert.equal(plan.documents,false);
});
