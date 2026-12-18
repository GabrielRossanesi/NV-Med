import assert from 'node:assert/strict';
import test from 'node:test';
import { coverageDays, coverageWeeks, dashboardAgenda, dashboardPayments, dashboardRange, dashboardShiftMatches, doctorsWithDocumentIssues, moveDashboardMonth } from '../src/lib/dashboardOverview.ts';
import { documentsAffectingSchedule, urgentDashboardItems, vacanciesWithin24Hours } from '../src/lib/dashboardPending.ts';

test('daily coverage preserves a regular deficit when a different turn is overstaffed', () => {
  const day = '2026-11-10';
  const sector = { id: 'sector', coveragePeriods: [
    { kind: 'day', startTime: '07:00', endTime: '19:00', requiredDoctors: 1 },
    { kind: 'night', startTime: '19:00', endTime: '07:00', requiredDoctors: 1 },
  ] };
  const shift = { date: day, sectorId: sector.id, startTime: '07:00', endTime: '19:00', status: 'confirmed' };
  const shifts = [{ ...shift, doctorId: 'a' }, { ...shift, doctorId: 'b' }, { ...shift, status: 'cancelled', startTime: '19:00', endTime: '07:00', doctorId: 'c' }];
  assert.deepEqual(coverageDays(day, [sector], shifts, 2), [
    { day, required: 2, deficit: 1 },
    { day: '2026-11-11', required: 2, deficit: 2 },
  ]);
});

test('document issues count a doctor once, include missing required files and honor unit scope', () => {
  const doctors = [{ id: 'a', name: 'Ana', linkedUnits: [] }, { id: 'b', name: 'Bruno', linkedUnits: [] }];
  const requirements = [{ type: 'crm', required: true, unitIds: ['u1'] }, { type: 'diploma', required: true, unitIds: ['u1'] }];
  const shifts = [{ doctorId: 'a', unitId: 'u1', status: 'confirmed' }, { doctorId: 'b', unitId: 'u1', status: 'cancelled' }];
  const issues = doctorsWithDocumentIssues(doctors, [{ doctorId: 'a', type: 'crm', status: 'expired' }], shifts, new Date('2026-11-10T12:00:00').getTime(), requirements, 30);
  assert.deepEqual(issues.map(({ doctor, expired, pending }) => [doctor.id, expired, pending]), [['a', 1, 2]]);
});

test('balances include older PJ shifts and exclude other employment, vacancies, cancellations and paid items', () => {
  const today = '2026-11-10';
  const shift = { doctorId: 'a', employmentType: 'pj', status: 'completed', date: '2026-10-28', paymentStatus: 'pending', paymentAmount: 100, paymentDueDate: '2026-10-30' };
  const shifts = [shift,
    { ...shift, date: today, paymentFrequency: 'monthly', paymentAmount: 200, paymentDueDate: today },
    { ...shift, date: today, paymentStatus: 'paid' },
    { ...shift, status: 'cancelled' },
    { ...shift, doctorId: undefined },
    { ...shift, employmentType: 'clt', paymentAmount: 1300 },
    { ...shift, employmentType: 'concursado', paymentAmount: 1400 },
    { ...shift, employmentType: undefined, paymentAmount: 1500 },
    { ...shift, paymentAmount: undefined },
  ];
  assert.deepEqual(dashboardPayments(shifts, today), {
    pending: 300, overdue: 100, onDelivery: { count: 1, amount: 100 }, paidThisMonth: 1, nextDue: [[today, 200]],
  });
});

test('dashboard periods include the first and last calendar dates and roll across years', () => {
  const today = '2026-12-31';
  assert.deepEqual(dashboardRange(today, 'today'), { start: today, end: today, length: 1 });
  assert.deepEqual(dashboardRange(today, 'tomorrow'), { start: '2027-01-01', end: '2027-01-01', length: 1 });
  assert.deepEqual(dashboardRange(today, 'week'), { start: today, end: '2027-01-06', length: 7 });
  for (const [month, days] of [['2026-02', 28], ['2028-02', 29], ['2026-11', 30], ['2026-12', 31]]) {
    assert.deepEqual(dashboardRange(today, 'month', month), { start: `${month}-01`, end: `${month}-${days}`, length: days });
  }
  assert.equal(moveDashboardMonth('2026-12', 1), '2027-01');
  assert.equal(moveDashboardMonth('2027-01', -1), '2026-12');
});

test('monthly bars preserve totals and delimit partial weeks without adding days outside the month', () => {
  const { start, end, length } = dashboardRange('2026-11-10', 'month');
  const shifts = [
    { id: 'a', date: start, status: 'confirmed', doctorId: 'doctor' },
    { id: 'b', date: end, status: 'open' },
    { id: 'c', date: '2026-12-01', status: 'confirmed', doctorId: 'doctor' },
    { id: 'd', date: end, status: 'cancelled', doctorId: 'doctor' },
  ];
  const weeks = coverageWeeks(coverageDays(start, [], shifts, length, true));
  assert.equal(weeks.length, 6);
  assert.equal(weeks[0].day, start);
  assert.equal(weeks.at(-1).end, end);
  assert.equal(weeks.reduce((sum, week) => sum + week.required, 0), 2);
  assert.equal(weeks.reduce((sum, week) => sum + week.deficit, 0), 1);
});

test('unit and specialty filters preserve explicit attribution and exclude ambiguous vacancies', () => {
  const doctors = new Map([['d', { specialty: 'Cirurgia' }]]);
  const sectors = new Map([['one', { specialties: ['Cirurgia'] }], ['many', { specialties: ['Cirurgia', 'Pediatria'] }]]);
  const shift = { unitId: 'u', sectorId: 'many', doctorId: 'd' };
  assert.equal(dashboardShiftMatches(shift, 'u', 'Cirurgia', doctors, sectors), true);
  assert.equal(dashboardShiftMatches(shift, 'other', 'Cirurgia', doctors, sectors), false);
  assert.equal(dashboardShiftMatches({ ...shift, specialty: 'Pediatria' }, 'u', 'Cirurgia', doctors, sectors), false);
  assert.equal(dashboardShiftMatches({ ...shift, doctorId: undefined }, 'u', 'Cirurgia', doctors, sectors), false);
  assert.equal(dashboardShiftMatches({ ...shift, doctorId: undefined, sectorId: 'one' }, 'u', 'Cirurgia', doctors, sectors), true);
});

test('agenda keeps overnight shifts in the daily view and lists each monthly shift once by its start', () => {
  const night = { id: 'night', date: '2026-10-31', startTime: '19:00', endTime: '07:00', doctorId: 'd', status: 'confirmed' };
  const first = { ...night, id: 'first', date: '2026-11-01', startTime: '07:00', endTime: '19:00' };
  const last = { ...night, id: 'last', date: '2026-11-30' };
  const shifts = [last, { ...first, status: 'cancelled' }, first, night];
  assert.deepEqual(dashboardAgenda(shifts, '2026-11-01', '2026-11-01', true).map(item => item.id), ['night', 'first']);
  assert.deepEqual(dashboardAgenda(shifts, '2026-11-01', '2026-11-30', false).map(item => item.id), ['first', 'last']);
});

test('rolling vacancies use the allocation clock and include the 24-hour boundary across dates', () => {
  const now = Date.parse('2026-12-07T14:00:00Z');
  const shift = { id: 'boundary', unitId: 'unit', date: '2026-12-08', startTime: '10:00', endTime: '14:00', status: 'open' };
  const shifts = [shift,
    { ...shift, id: 'too-late', startTime: '10:01' },
    { ...shift, id: 'paid', paymentStatus: 'paid' },
    { ...shift, id: 'assigned', doctorId: 'doctor' },
    { ...shift, id: 'cancelled', status: 'cancelled' },
    { ...shift, id: 'unavailable' },
    { ...shift, id: 'past', date: '2026-12-07', startTime: '09:50' },
    { ...shift, id: 'fragment', coveragePost: { date: '2026-12-07', timeZone: 'America/Manaus',
      segmentStartsAt: '2026-12-08T02:00:00Z', segmentEndsAt: '2026-12-08T03:00:00Z' } },
  ];
  const fragment = shifts.at(-1);
  shifts.push({ ...fragment, id: 'missing-publication' },
    { ...fragment, id: 'withdrawn', coveragePost: { ...fragment.coveragePost, published: false } });
  const available = new Set(shifts.filter(item => !['unavailable', 'missing-publication'].includes(item.id)).map(item => item.id));
  const vacancies = vacanciesWithin24Hours(shifts, available, now, new Map([['unit', 'America/Manaus']]));
  assert.deepEqual(urgentDashboardItems(vacancies, [], now).map(item => [item.shift.id, item.shift.date]),
    [['fragment', '2026-12-07'], ['boundary', '2026-12-08']]);
});

test('documents affect only applicable assignments, including validity during overnight shifts and missing files', () => {
  const now = Date.parse('2026-12-07T14:00:00Z');
  const doctor = { id: 'doctor', name: 'Pessoa de teste', specialty: 'Clínica', crmUf: 'SP' };
  const shift = { id: 'night', doctorId: 'doctor', unitId: 'unit', specialty: 'Cirurgia', status: 'confirmed',
    date: '2026-12-07', startTime: '19:00', endTime: '07:00' };
  const requirements = [
    { type: 'crm', name: 'CRM', required: true, states: ['SP'], specialties: ['Cirurgia'], unitIds: ['unit'] },
    { type: 'rq_e', name: 'Certificado', required: true, specialties: ['Cirurgia'], unitIds: ['unit'] },
    { type: 'no-renewal', name: 'Registro', required: true, annualRenewal: true, unitIds: ['unit'] },
    { type: 'wrong-unit', required: true, unitIds: ['elsewhere'] },
    { type: 'wrong-state', required: true, states: ['RJ'] },
    { type: 'optional', required: false },
  ];
  const approved = { status: 'approved', filePath: 'synthetic/fixture.pdf' };
  const files = new Map([['doctor', [{ ...approved, id: 'crm', type: 'crm', expiryDate: '2026-12-07' },
    { ...approved, id: 'renewal', type: 'no-renewal' }]]]);
  const issues = documentsAffectingSchedule([doctor], files, [
    { ...shift, id: 'later', date: '2027-01-06', status: 'pending' }, shift,
    { ...shift, id: 'yesterday', date: '2026-12-06' }, { ...shift, status: 'cancelled' },
    { ...shift, status: 'completed' },
  ], requirements, now);
  assert.deepEqual(issues.map(item => [item.type, item.status, item.documentId, item.shifts.map(shift => shift.id)]), [
    ['crm', 'expires_before_end', 'crm', ['night', 'later']], ['rq_e', 'not_sent', undefined, ['night', 'later']],
    ['no-renewal', 'validity_missing', 'renewal', ['night', 'later']],
  ]);
  assert.doesNotMatch(JSON.stringify(issues), /synthetic\/fixture/);
  const first = issues[0].shifts[0];
  const vacancy = { ...first, id: 'vacancy', start: first.start - 60_000 };
  const laterVacancy = { ...vacancy, id: 'later-vacancy', start: first.start + 60_000 };
  assert.deepEqual(urgentDashboardItems([laterVacancy, vacancy], issues, now).map(item => item.shift.id),
    ['vacancy', 'night', 'night', 'night', 'later-vacancy']);
  assert.deepEqual(urgentDashboardItems([], issues, first.end).map(item => item.shift.id), ['later', 'later', 'later']);
});
