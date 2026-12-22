import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { portalSlot, vacancyLabels } from '../src/lib/vacancy.ts';
import { scheduleVacancy, vacancyCounts, assignmentConfirmation, isCriticalCoverage, scheduleAllocations, scheduleConflictIds, selectedScheduleSector } from '../src/lib/scheduleCalendar.ts';
import { summarizeSectorCoverage } from '../src/lib/scheduling.ts';
import { filterSchedulePeriod, scheduleShiftMatches, isAvailableScheduleVacancy } from '../src/lib/scheduleFiltering.ts';

// Render the real TSX components without starting Next or connecting to Supabase.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modules = new Map();
const sourceMocks = new Map();
function loadSource(filename) {
  if (filename.endsWith('.json')) return JSON.parse(readFileSync(filename, 'utf8'));
  if (modules.has(filename)) return modules.get(filename).exports;
  const sourceModule = { exports: {} };
  modules.set(filename, sourceModule);
  const nativeRequire = createRequire(filename);
  const requireSource = specifier => {
    if (sourceMocks.has(specifier)) return sourceMocks.get(specifier);
    if (!specifier.startsWith('.') && !specifier.startsWith('@/')) return nativeRequire(specifier);
    const target = specifier.startsWith('@/') ? path.join(root, 'src', specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
    const resolved = [target, `${target}.tsx`, `${target}.ts`].find(file => existsSync(file));
    if (!resolved) throw new Error(`Source not found: ${specifier}`);
    return loadSource(resolved);
  };
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
    fileName: filename,
  });
  new Function('require', 'module', 'exports', outputText)(requireSource, sourceModule, sourceModule.exports);
  return sourceModule.exports;
}
const Calendar = loadSource(path.join(root, 'src/components/schedule/ScheduleCalendarView.tsx')).default;
const day = '2026-11-16';
const week = Array.from({ length: 7 }, (_, index) => `2026-11-${16 + index}`);
const sector = { id: 'sector', organizationId: 'org', unitId: 'unit', name: 'Cirurgia Geral - PS', status: 'active', specialties: ['Cirurgia Geral'], requiredDoctors: 3, defaultStartTime: '07:00', defaultEndTime: '19:00' };
const doctors = ['Ana Carolina de Albuquerque', 'Bruno Mendes', 'Carla Silva'].map((name, index) => ({ id: `doctor-${index}`, name }));
const base = { id: 'shift-0', organizationId: 'org', sectorId: sector.id, unitId: 'unit', doctorId: doctors[0].id, date: day, startTime: '07:00', endTime: '19:00', type: 'onsite', status: 'confirmed' };
const assigned = doctors.map((doctor, index) => ({ ...base, id: `shift-${index}`, doctorId: doctor.id }));
const noop = () => {};
const props = { view: 'day', date: day, week, month: '2026-11', firstDayOffset: 0, daysInMonth: 30,
  units: [{ id: 'unit', name: 'Hospital de teste' }], sectors: [sector], doctors, shifts: assigned,
  now: new Date('2026-11-01T00:00:00').getTime(), availableVacancyIds: new Set(['vacancy','v2','v3']),
  employment: '', doctorId: '', periodKind: '', documentFilter: 'all', focus: null, coverageFilter: 'all', statusFilter: 'all', doctorWarnings: new Map(),
  canSeeFinancial: false, canEditSchedule: false, canCreateSchedule: false, canDeleteSchedule: false,
  onSelectDate: noop, onSelectSector: noop, onOpenShift: noop, onEditShift: noop, onDeleteShift: noop, onDeleteTurn: noop, onCopyPeriod: async () => '',
};
function render(overrides = {}) { return renderToStaticMarkup(createElement(Calendar, { ...props, ...overrides })); }
function table(overrides = {}) { return render(overrides).match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] || ''; }
function count(text, value) { return text.replace(/ title="[^"]*"/g, '').split(value).length - 1; }

test('open vacancies exclude filled, unpublished and planned posts in all calendar modes and their inspector', () => {
  const shifts = [base, { ...assigned[1], status: 'pending' },
    { ...base, id: 'vacancy', doctorId: undefined, status: 'open', startTime: '09:00' },
    { ...base, id: 'unpublished', doctorId: undefined, status: 'open', startTime: '10:00' }];
  for (const view of ['month', 'week', 'day']) {
    const html = render({ view, shifts, statusFilter: 'open', focus: { day, nonce: 1 } });
    for (const doctor of doctors) assert.ok(!html.includes(doctor.name));
    assert.ok(html.includes('Vaga aberta'));
    assert.ok(html.includes('09:00–19:00'));
    assert.ok(!html.includes('10:00–19:00'));
    assert.ok(!html.includes('Posto previsto por criar'));
    assert.ok(!html.includes('Sem plantões'));
    assert.ok(html.includes('1 vaga'));
    assert.ok(html.includes('Cobertura total do dia: 2/3'));
    assert.ok(!html.includes('Excluir este turno'));
  }
});

test('the same item predicate intersects specialty, employment, shift, documents and ad hoc filters', () => {
  const shifts = [{ ...base, id: 'vacancy', doctorId: undefined, status: 'open', employmentType: 'pj', specialty: 'Cirurgia Geral', coverageMode: 'adhoc' },
    { ...assigned[1], employmentType: 'pj' }, { ...base, id: 'private', doctorId: undefined, status: 'open', employmentType: 'clt' }];
  const period = summarizeSectorCoverage(sector, shifts).periods[0];
  const filters = { ...props, statusFilter: 'open', employment: 'pj', specialty: 'Cirurgia Geral', coverageMode: 'adhoc', periodKind: 'day' };
  const context = { now: props.now, availableVacancyIds: props.availableVacancyIds, conflicts: new Set(), warnings: new Map() };
  const filtered = filterSchedulePeriod(period, sector, day, filters, context);
  const list = shifts.filter(shift => scheduleShiftMatches(shift, sector, period, filters, context));
  assert.deepEqual(filtered.items.map(shift => shift.id), ['vacancy']);
  assert.deepEqual(filtered.items, list);
  assert.equal(filtered.uncreated, 0);
  assert.equal(filtered.required, period.required);
  for (const incompatible of [{ employment: 'clt' }, { periodKind: 'night' }, { specialty: 'Ortopedia' }, { doctorId: doctors[0].id }, { coverageMode: 'regular' }, { documentFilter: 'regular' }]) {
    assert.equal(filterSchedulePeriod(period, sector, day, { ...filters, ...incompatible }, context).items.length, 0);
  }
});

test('availability is fail-closed and excludes expired, paid, cancelled, completed and occupied posts', () => {
  const vacancy = { ...base, id: 'vacancy', doctorId: undefined, status: 'open' };
  const context = { now: props.now, availableVacancyIds: props.availableVacancyIds, conflicts: new Set(), warnings: new Map() };
  assert.equal(isAvailableScheduleVacancy(vacancy, context), true);
  assert.equal(isAvailableScheduleVacancy(vacancy, { ...context, availableVacancyIds: new Set() }), false);
  for (const change of [{ status: 'cancelled' }, { status: 'completed' }, { doctorId: base.doctorId }, { paymentStatus: 'paid' }, { date: '2026-10-31' }]) {
    assert.equal(isAvailableScheduleVacancy({ ...vacancy, ...change }, context), false);
  }
});

test('calendar presents uncovered posts as red vacancies without changing availability, history or actions', () => {
  const shift = { ...base, id: 'vacancy', doctorId: undefined, status: 'open', approvalStartedAt: day + 'T10:00:00Z' };
  const start = Date.parse(shift.approvalStartedAt);
  for (const [now, published, label] of [
    [start - 1, true, 'Vaga aberta'],
    [start - 1, false, 'Indisponível para captação'],
    [start, true, 'Posto sem médico'],
    [start + 86400000, false, 'Posto sem médico'],
  ]) {
    const options = { shifts: [shift], now, availableVacancyIds: published ? new Set([shift.id]) : new Set(), onHistory: noop };
    const html = inspector(options);
    const card = table(options);
    if (label === 'Posto sem médico') {
      assert.match(card, /title="Vaga aberta · [^"]+"[^>]+data-schedule-tone="available"/);
      assert.doesNotMatch(card, /Posto sem médico/);
      assert.doesNotMatch(table({ ...options, statusFilter: 'open' }), /Vaga aberta/);
      assert.match(table({ ...options, statusFilter: 'uncovered' }), /Vaga aberta/);
    } else {
      assert.ok(card.includes(label));
    }
    assert.ok(html.split('</article>')[0].includes(label));
    assert.ok(html.includes(`Ver histórico · ${label} ·`));
    if (label !== 'Vaga aberta') assert.doesNotMatch(html, /Vaga aberta|Ver vaga|Preencher vaga/);
  }
});

test('only the saved gap is red in a partial post, while the assigned segment and planned slot keep their tones', () => {
  const post = { id: 'post', date: day, startTime: '07:00', endTime: '19:00', capacity: 1, published: false,
    startsAt: day + 'T10:00:00Z', endsAt: day + 'T22:00:00Z' };
  const split = day + 'T16:00:00Z';
  const shifts = [
    { ...base, employmentType: 'clt', endTime: '13:00', coveragePost: { ...post, segmentStartsAt: post.startsAt, segmentEndsAt: split } },
    { ...base, id: 'gap', startTime: '13:00', employmentType: 'pj', doctorId: undefined, status: 'open',
      coveragePost: { ...post, segmentStartsAt: split, segmentEndsAt: post.endsAt } },
  ];
  const options = { shifts, now: Date.parse(split), sectors: [{ ...sector, requiredDoctors: 2 }] };
  for (const view of ['month','week','day']) {
    for (const mobile of [true,false]) {
      const html = table({ ...options, view, mobile });
      assert.equal(count(html, 'data-schedule-tone="available"'), 1);
      assert.match(html, /title="Ana Carolina de Albuquerque · Diurno · 07:00–13:00"[^>]+data-schedule-tone="day"/);
      assert.match(html, /title="Vaga aberta · Diurno · 13:00–19:00 · 6h"[^>]+data-schedule-tone="available"/);
      assert.match(html, /title="Posto previsto por criar · [^"]+"[^>]+data-schedule-tone="planned"/);
      assert.match(html, />CLT</);
      assert.doesNotMatch(html, /PJ \(previsto\)/);
      assert.doesNotMatch(html, /Posto sem médico/);
    }
  }
  assert.match(render({ ...options, mobile:true, view:'week' }), /Com vaga aberta/);
  assert.deepEqual(vacancyCounts(shifts, options), { open:0, uncovered:1, unavailable:0 });
});

test('history never turns an assigned shift with missing doctor metadata into a vacancy', () => {
  const html = inspector({ shifts: [base], doctors: [], onHistory: noop });
  assert.match(html, /Ver histórico · Médico não encontrado/);
  assert.doesNotMatch(html, /Vaga aberta|Posto sem médico/);
});

test('overnight gaps use the segment start and require actual availability for recruitment', () => {
  const post = { id: 'post', date: day, startTime: '19:00', endTime: '07:00', capacity: 1, published: true,
    startsAt: day + 'T22:00:00Z', endsAt: '2026-11-17T10:00:00Z',
    segmentStartsAt: '2026-11-17T05:00:00Z', segmentEndsAt: '2026-11-17T10:00:00Z' };
  const gap = { ...base, id: 'vacancy', doctorId: undefined, status: 'open', date: '2026-11-17',
    startTime: '02:00', endTime: '07:00', coveragePost: post };
  const start = Date.parse(post.segmentStartsAt);
  const options = { shifts: [gap], now: start - 1, onHistory: noop };
  assert.match(inspector(options), /Ver histórico · Vaga aberta/);
  assert.match(inspector({ ...options, now: start }), /Ver histórico · Posto sem médico/);
  assert.match(inspector({ ...options, availableVacancyIds: new Set() }), /Ver histórico · Indisponível para captação/);
  for (const override of [{ published: false }, { cancelled: true }]) {
    const shifts = [{ ...gap, coveragePost: { ...post, ...override } }];
    assert.match(inspector({ ...options, shifts }), /Ver histórico · Indisponível para captação/);
    assert.doesNotMatch(inspector({ ...options, shifts, statusFilter: 'open' }), /Ver histórico ·/);
  }
});

test('shared cards retain full name tooltips, two-line monthly names and chronological times', () => {
  const shifts = [{ ...base, startTime: '15:00', endTime: '18:00' }, { ...assigned[1], startTime: '08:00', endTime: '12:00' }];
  const month = table({ view: 'month', shifts });
  assert.ok(month.includes('line-clamp-2'));
  assert.ok(month.includes(`title="${doctors[0].name}`));
  assert.ok(!month.includes('truncate'));
  assert.ok(month.indexOf(doctors[1].name) < month.indexOf(doctors[0].name));
  assert.ok(month.includes('15:00–18:00'));
  assert.ok(!table({ view: 'week', shifts }).includes('line-clamp-2'));
  const filtered = table({ view: 'month', shifts, doctorId: doctors[0].id });
  assert.ok(filtered.includes('1 item'));
  assert.ok(filtered.includes('Cobertura total: 2 médicos escalados para 3 postos'));
});

test('full coverage shows every full name without redundant coverage or administrative text', () => {
  const html = table();
  for (const doctor of doctors) assert.ok(html.includes(doctor.name));
  assert.ok(!html.includes('Confirmado'));
  assert.ok(html.includes('3/3'));
  assert.ok(!html.includes('Vaga aberta'));
  assert.ok(!html.includes('em falta'));
  assert.ok(!html.includes('truncate'));
});

test('pending confirmations occupy positions and never create vacancies', () => {
  const html = table({ shifts: assigned.map(shift => ({ ...shift, status: 'pending' })) });
  assert.equal(count(html, 'Aguardando confirmação'), 0);
  assert.equal(html, table());
  assert.ok(html.includes('3/3'));
  assert.ok(!html.includes('Vaga aberta'));
});

test('partial and empty coverage list each saved and uncreated position', () => {
  const vacancy = { ...base, id: 'vacancy', doctorId: undefined, status: 'open' };
  const partial = table({ shifts: [base, vacancy] });
  assert.ok(partial.includes('1/3'));
  assert.equal(count(partial, 'Vaga aberta'), 1);
  assert.equal(count(partial, 'Posto previsto por criar'), 1);
  assert.equal(count(table({ shifts: [] }), 'Posto previsto por criar'), 3);
  assert.equal(count(table({ shifts: [vacancy, { ...vacancy, id: 'v2' }, { ...vacancy, id: 'v3' }] }), 'Vaga aberta'), 3);
});

test('monthly multi-sector view shows each assignment once with its sector caption', () => {
  const other = { ...sector, id: 'other-sector', name: 'Ortopedia — PS' };
  const html = render({ view: 'month', sectors: [sector, other], shifts: [base, { ...base, id: 'other-shift', doctorId: doctors[1].id, sectorId: other.id }] });
  assert.equal(count(html, doctors[0].name), 1);
  assert.equal(count(html, doctors[1].name), 1);
  assert.ok(html.includes(other.name));
  assert.ok(html.includes(sector.name));
});

function inspector(overrides = {}) {
  return render({ focus: { day }, ...overrides }).split('<dialog')[1];
}

test('the day summary separates full coverage from pending confirmation and visible document warnings', () => {
  const notes = 'Passagem de plantão '.repeat(15) + 'texto integral';
  const shifts = [{ ...base, notes, paymentAmount: 1234, employmentType: 'pj', status: 'pending' }, ...assigned.slice(1)];
  const doctorWarnings = new Map([[base.doctorId, { warning: true, blocked: true }]]);
  const html = inspector({ shifts, doctorWarnings });
  assert.match(html, /Cobertura total do dia: 3\/3 postos ocupados/);
  assert.match(html, /Cobertura completa/);
  assert.match(html, /1 confirmação pendente/);
  assert.match(html, /Impedimento documental[\s\S]+aria-expanded="false"[\s\S]+Detalhes administrativos/);
  assert.ok(html.includes(notes));
  assert.doesNotMatch(html, /1\.234,00|Histórico administrativo dos plantões/);
  const admin = inspector({ shifts, canSeeFinancial: true, onHistory: noop });
  assert.match(admin, /1\.234,00/);
  assert.match(admin, /<\/article>[\s\S]+aria-expanded="false"[\s\S]+Histórico administrativo dos plantões/);
  assert.equal(count(admin, 'Ver histórico ·'), shifts.length);
});

test('a filtered fractional post keeps its coverage and counts only fully covered positions', () => {
  const post = { id: 'post', date: day, startTime: '07:00', endTime: '19:00', capacity: 1,
    startsAt: day + 'T10:00:00Z', endsAt: day + 'T22:00:00Z' };
  const split = day + 'T16:00:00Z';
  const shifts = [{ ...base, endTime: '13:00', coveragePost: { ...post, segmentStartsAt: post.startsAt, segmentEndsAt: split } },
    { ...base, id: 'vacancy', doctorId: undefined, status: 'open', startTime: '13:00',
      coveragePost: { ...post, segmentStartsAt: split, segmentEndsAt: post.endsAt } }];
  const options = { sectors: [{ ...sector, requiredDoctors: 1 }], shifts, canDeleteSchedule: true };
  const html = inspector(options);
  assert.match(html, /0\/1 posições integralmente cobertas/);
  assert.match(html, /07:00–13:00[\s\S]+Vaga aberta[\s\S]+13:00–19:00/);
  assert.doesNotMatch(html, /Excluir/);
  const filtered = inspector({ ...options, statusFilter: 'open' });
  assert.doesNotMatch(filtered, /Ana Carolina/);
  assert.equal(count(filtered, 'aria-valuenow="50"'), 2);
  assert.match(filtered, /Cobertura parcial/);
  const full = inspector({ ...options, shifts: [shifts[0], { ...shifts[1], doctorId: doctors[1].id, status: 'pending' }] });
  assert.match(full, /1\/1 posições integralmente cobertas/);
  assert.equal(count(full, 'aria-valuenow="100"'), 2);
});

test('surplus regular assignments do not hide an open ad hoc vacancy', () => {
  const vacancy = { ...base, id: 'vacancy', doctorId: undefined, status: 'open', coverageMode: 'adhoc' };
  const html = inspector({ sectors: [{ ...sector, requiredDoctors: 1 }], shifts: [base, assigned[1], vacancy] });
  assert.match(html, /Vaga avulsa/);
  assert.match(html, /Cobertura parcial/);
  assert.equal(count(html, 'aria-valuenow="50"'), 2);
});

test('the inspector groups sectors by unit, including shared hours and additional turns', () => {
  const coveragePeriods = [
    { kind: 'day', startTime: '08:00', endTime: '18:00', requiredDoctors: 1 },
    { kind: 'night', startTime: '18:00', endTime: '08:00', requiredDoctors: 1 },
  ];
  const sectors = [{ ...sector, coveragePeriods }, { ...sector, id: 'b', unitId: 'other', name: 'Pediatria', coveragePeriods },
    { ...sector, id: 'c', name: 'UTI', requiredDoctors: 1 }];
  const shifts = [base, { ...assigned[1], sectorId: 'b', unitId: 'other' }, { ...assigned[2], sectorId: 'c' }];
  const html = inspector({ units: [...props.units, { id: 'other', name: 'Hospital B' }], sectors, shifts });
  assert.equal(count(html, 'Hospital de teste'), 1);
  assert.equal(count(html, '<article'), 5);
  assert.match(html, /Cobertura total do dia: 3\/5/);
  const [first, second] = html.split('Hospital B');
  assert.match(first, /Cirurgia Geral - PS[\s\S]+Ana Carolina[\s\S]+Noturno[\s\S]+UTI[\s\S]+Carla Silva/);
  assert.ok(!first.includes('Bruno Mendes'));
  assert.match(second, /Pediatria[\s\S]+Bruno Mendes/);
});

test('the day inspector keeps editing actions permission-controlled', () => {
  const shifts = [base, { ...base, id: 'vacancy', doctorId: undefined, status: 'open' }];
  const focus = { day, sectorId: sector.id, kind: 'day', nonce: 1 };
  assert.ok(!render({ shifts, focus }).includes('>Preencher vaga</button>'));
  assert.ok(render({ shifts, focus, canEditSchedule: true }).includes('>Preencher vaga</button>'));
  assert.ok(render({ shifts, focus, canCreateSchedule: true }).includes('>Criar</button>'));
});

test('day details use the shared labelled dialog and keep day buttons distinct', () => {
  const html = render({ focus: { day } });
  assert.match(html, /aria-haspopup="dialog"[^>]*aria-label="Ver plantões/);
  assert.match(html, /<dialog[^>]+data-day="true"[^>]*aria-labelledby=/);
  assert.match(html, /aria-label="Fechar detalhes"/);
  assert.match(html, /Cobertura total do dia/);
});

test('record buttons distinguish shifts on the same day and keep the day action separate', () => {
  const dualSector = { ...sector, coveragePeriods: [
    { kind: 'day', startTime: '07:00', endTime: '19:00', requiredDoctors: 2 },
    { kind: 'night', startTime: '19:00', endTime: '07:00', requiredDoctors: 2 },
  ] };
  const night = { ...base, id: 'night', startTime: '19:00', endTime: '07:00' };
  const vacancy = { ...base, id: 'vacancy', doctorId: undefined, status: 'open' };
  const privatePost = { ...night, id: 'private', doctorId: undefined, status: 'open' };
  const shifts = [base, night, vacancy, privatePost];
  const entries = summarizeSectorCoverage(dualSector, shifts).periods.flatMap(period =>
    scheduleAllocations(period, new Map(doctors.map(doctor => [doctor.id, doctor])), props));
  assert.deepEqual(new Set(entries.map(entry => entry.shiftId)), new Set(shifts.map(shift => shift.id)));
  for (const view of ['day', 'week', 'month']) {
    const html = table({ view, shifts, sectors: [dualSector] });
    assert.equal(count(html, doctors[0].name), 2);
    assert.match(html, /<button[^>]+data-schedule-tone="day"/);
    assert.match(html, /<button[^>]+data-schedule-tone="night"/);
    assert.match(html, /<button[^>]+data-schedule-tone="available"/);
    assert.match(html, /<button[^>]+data-schedule-tone="unpublished"/);
    assert.match(html, /<button[^>]+aria-label="Ver plantões de/);
    assert.doesNotMatch(html, /<button\b(?:(?!<\/button>).)*<button\b/);
  }
});

test('overnight conflicts and exchange remain in the inspector while allocation stays clean', () => {
  const night = { ...base, id: 'night', sectorId: 'other-sector', date: '2026-11-15', startTime: '19:00', endTime: '08:00' };
  const shifts = [{ ...base, exchangeRequested: true }, night];
  assert.deepEqual([...scheduleConflictIds(shifts)].sort(), ['night', 'shift-0']);
  const html = table({ shifts });
  assert.ok(html.includes(doctors[0].name));
  assert.ok(!html.includes('Confirmado'));
  assert.ok(!html.includes('Troca solicitada'));
  assert.ok(!html.includes('Conflito de horário'));
  const inspector = render({ shifts, focus: { day, sectorId: sector.id, kind: 'day', nonce: 1 } }).split('<dialog')[1];
  assert.ok(inspector.includes('Confirmado'));
  assert.ok(inspector.includes('Troca solicitada'));
  assert.ok(inspector.includes('Conflito de horário'));
  assert.equal(scheduleConflictIds([base, { ...night, status: 'cancelled' }]).size, 0);
});

test('critical coverage includes upcoming vacancies, conflicts and blocking documents', () => {
  const period = summarizeSectorCoverage(sector, [base]).periods[0];
  const now = new Date('2026-11-16T06:00:00').getTime();
  assert.equal(isCriticalCoverage(period, day, new Set(), new Map(), now), true);
  assert.equal(isCriticalCoverage(period, '2026-11-18', new Set(), new Map(), now), false);
  const full = summarizeSectorCoverage(sector, assigned).periods[0];
  assert.equal(isCriticalCoverage(full, day, new Set(), new Map(), now), false);
  assert.equal(isCriticalCoverage(full, day, new Set([base.id]), new Map(), now), true);
  assert.equal(isCriticalCoverage(full, day, new Set(), new Map([[base.doctorId, { warning: true, blocked: true }]]), now), true);
  const html = table({ doctorWarnings: new Map([[base.doctorId, { warning: true, blocked: true }]]), coverageFilter: 'critical' });
  assert.ok(!html.includes('Impedimento documental'));
  const inspector = render({ doctorWarnings: new Map([[base.doctorId, { warning: true, blocked: true }]]), focus: { day, sectorId: sector.id, kind: 'day', nonce: 1 } }).split('<dialog')[1];
  assert.ok(inspector.includes('Impedimento documental'));
  assert.ok(html.includes(doctors[0].name));
});

test('mobile date picker keeps the period visible and shows the selected day with direct actions', () => {
  const other = { ...assigned[1], date: week[1] };
  const vacancy = { ...base, id: 'vacancy', doctorId: undefined, status: 'open' };
  for (const view of ['week', 'month']) {
    const options = { view, mobile: true, shifts: [base, other, vacancy] };
    const html = render(options);
    assert.equal(count(html, 'class="nv-grid-date"'), view === 'month' ? 30 : 7);
    assert.equal(count(html, 'aria-pressed="true"'), 1);
    assert.match(html, /Com vaga aberta/);
    assert.match(table(options), /aria-label="Ver plantões de/);
    assert.match(table(options), /data-schedule-tone="available"/);
    assert.ok(table(options).includes(doctors[0].name));
    assert.ok(!table(options).includes(doctors[1].name));
    const next = table({ ...options, date: week[1] });
    assert.ok(next.includes(doctors[1].name));
    assert.ok(!next.includes(doctors[0].name));
    assert.ok(!next.includes('Vaga aberta'));
    const filtered = render({ ...options, doctorId: doctors[1].id });
    assert.match(filtered, /Resultados por dia/);
    assert.match(filtered, /Nenhum resultado/);
    assert.doesNotMatch(filtered, /Com vaga aberta|Vaga aberta|Postos cobertos/);
  }
});

test('large teams and long names remain present in desktop and mobile markup', () => {
  const doctors = Array.from({ length: 18 }, (_, index) => ({ id: `many-${index}`, name: `Médico ${index} Nome Completo de Albuquerque` }));
  const shifts = doctors.map(doctor => ({ ...base, id: doctor.id, doctorId: doctor.id }));
  const html = render({ doctors, shifts });
  for (const doctor of doctors) assert.equal(count(html, doctor.name), 1);
  assert.ok(!table({ doctors, shifts }).includes('overflow-y'));
  assert.ok(html.includes('sticky top-0'));
  assert.ok(!table({ doctors, shifts }).includes('line-clamp-2'));
});

test('rerendering updated props reflects assignment, removal and confirmation immediately', () => {
  assert.equal(count(table({ shifts: [] }), 'Posto previsto por criar'), 3);
  assert.equal(count(table({ shifts: [{ ...base, status: 'pending' }] }), 'Posto previsto por criar'), 2);
  assert.ok(table({ shifts: [{ ...base, status: 'pending' }] }).includes(doctors[0].name));
  assert.equal(table({ shifts: [base] }), table({ shifts: [{ ...base, status: 'pending' }] }));
  const focus = { day, sectorId: sector.id, kind: 'day', nonce: 1 };
  assert.ok(render({ shifts: [{ ...base, status: 'pending' }], focus }).split('<dialog')[1].includes('Aguardando confirmação'));
  assert.ok(render({ shifts: [base], focus }).split('<dialog')[1].includes('Confirmado'));
  assert.ok(!table({ shifts: [{ ...base, status: 'cancelled' }] }).includes(doctors[0].name));
});

test('filters select only matching shifts without counting pending confirmations as open', () => {
  const shifts = [base, { ...assigned[1], status: 'pending' }, assigned[2]];
  assert.ok(!table({ shifts, coverageFilter: 'pending' }).includes(doctors[0].name));
  assert.ok(table({ shifts, coverageFilter: 'pending' }).includes(doctors[1].name));
  assert.ok(!table({ shifts, doctorId: doctors[1].id }).includes(doctors[0].name));
  assert.ok(table({ shifts, doctorId: doctors[1].id }).includes(doctors[1].name));
  assert.ok(!table({ shifts, coverageFilter: 'open' }).includes(doctors[1].name));
  assert.ok(table({ shifts, coverageFilter: 'complete' }).includes(doctors[1].name));
});

test('inspector keeps assignments, copy, create and delete controls governed by permissions', () => {
  const focus = { day, sectorId: sector.id, kind: 'day', nonce: 1 };
  const viewer = render({ focus }).split('<dialog')[1];
  for (const doctor of doctors) assert.ok(viewer.includes(doctor.name));
  assert.ok(viewer.includes('disabled=""'));
  assert.ok(viewer.includes('Copiar dia anterior'));
  assert.ok(viewer.includes('Duplicar para amanhã'));
  assert.ok(!viewer.includes('Excluir este turno'));
  const editor = render({ focus, canEditSchedule: true, canCreateSchedule: true, canDeleteSchedule: true }).split('<dialog')[1];
  assert.ok(editor.includes('Excluir este turno'));
  assert.ok(!editor.includes('disabled=""'));
});

test('undefined confirmation remains neutral while occupancy uses doctor assignment', () => {
  assert.deepEqual(assignmentConfirmation('open'), { label: 'Confirmação não definida', tone: 'neutral' });
  const html = table({ shifts: [{ ...base, status: 'open' }] });
  assert.ok(html.includes('1/3'));
  assert.ok(!html.includes('Confirmação não definida'));
  assert.equal(count(html, 'Posto previsto por criar'), 2);
});

test('weekly and daily views show the intended dates, including weeks across month boundaries', () => {
  assert.equal(count(render({ view: 'week' }), 'scope="col"'), 7);
  assert.equal(count(render({ view: 'day' }), 'scope="col"'), 1);
  const boundaryWeek = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
  assert.ok(render({ view: 'week', week: boundaryWeek, shifts: [{ ...base, date: '2026-12-01' }] }).includes(doctors[0].name));
});

const activeUnit = { id: 'unit', organizationId: 'org', name: 'Hospital de teste', status: 'active' };
test('scope requires a selected active unit and sector from the same company', () => {
  assert.equal(selectedScheduleSector('', '', [activeUnit], [sector]), undefined);
  assert.equal(selectedScheduleSector('unit', '', [activeUnit], [sector]), undefined);
  assert.equal(selectedScheduleSector('', 'sector', [activeUnit], [sector]), undefined);
  assert.equal(selectedScheduleSector('unit', 'sector', [activeUnit], [sector]), sector);
  assert.equal(selectedScheduleSector('unit', 'sector', [{ ...activeUnit, status: 'inactive' }], [sector]), undefined);
  assert.equal(selectedScheduleSector('unit', 'sector', [activeUnit], [{ ...sector, status: 'inactive' }]), undefined);
  assert.equal(selectedScheduleSector('unit', 'sector', [activeUnit], [{ ...sector, unitId: 'foreign' }]), undefined);
  assert.equal(selectedScheduleSector('unit', 'sector', [activeUnit], [{ ...sector, organizationId: 'foreign' }]), undefined);
});

test('allocation entries separate filled positions from vacancies without administrative fields', () => {
  const period = summarizeSectorCoverage(sector, [{ ...base, status: 'pending' }, { ...base, id: 'vacancy', doctorId: undefined, status: 'open' }]).periods[0];
  const entries = scheduleAllocations(period, new Map(doctors.map(doctor => [doctor.id, doctor])), props);
  assert.equal(entries.length, 3);
  assert.equal(entries.filter(entry => entry.vacant).length, 2);
  assert.equal(entries[0].name, doctors[0].name);
  assert.ok(entries.every(entry => !('status' in entry) && !('exchangeRequested' in entry)));
});

test('Geral shows each segment contract independently, including planned vacancies and missing contracts', () => {
  const post = { id: 'split', date: day, capacity: 1, startTime: '07:00', endTime: '19:00',
    startsAt: day + 'T10:00:00Z', endsAt: day + 'T22:00:00Z' };
  const split = day + 'T16:00:00Z';
  const shifts = [
    { ...base, employmentType: 'clt', endTime: '13:00', coveragePost: { ...post, segmentStartsAt: post.startsAt, segmentEndsAt: split } },
    { ...assigned[1], employmentType: 'concursado', startTime: '13:00', coveragePost: { ...post, segmentStartsAt: split, segmentEndsAt: post.endsAt } },
    { ...base, id: 'extra', coverageMode: 'adhoc', employmentType: 'pj', startTime: '13:00' },
    assigned[2],
    { ...base, id: 'vacancy', doctorId: undefined, status: 'open', employmentType: 'concursado' },
    { ...base, id: 'v2', doctorId: undefined, status: 'open' },
  ];
  for (const view of ['month', 'week', 'day']) {
    const html = table({ shifts, view });
    assert.equal(count(html, 'data-employment-badge='), shifts.length - 1);
    assert.equal(count(html, 'Sem vínculo'), 2);
    assert.equal(count(html, 'Prefeitura (previsto)'), 1);
    assert.equal(count(html, '>Prefeitura<'), 1);
    assert.equal(count(html, '>CLT<'), 1);
    assert.equal(count(html, '>PJ<'), 0);
    assert.doesNotMatch(table({ shifts, view, employment: 'pj' }), /data-employment-badge/);
  }
});

test('monthly calendar shows names, times and vacancies throughout the month without administrative state', () => {
  const shifts = [base, { ...assigned[1], status: 'pending' }, { ...assigned[2], date: '2026-11-30', startTime: '19:00', endTime: '07:00' }];
  const html = table({ view: 'month', shifts, doctorWarnings: new Map([[base.doctorId, { warning: true, blocked: true }]]) });
  for (const doctor of doctors) assert.ok(html.includes(doctor.name));
  assert.ok(html.includes('Posto previsto por criar'));
  assert.ok(html.includes('19:00'));
  assert.ok(!html.includes('Aguardando confirmação'));
  assert.ok(!html.includes('Conflito de horário'));
  assert.ok(!html.includes('Impedimento documental'));
  assert.ok(!html.includes('postos por criar'));
  assert.ok(html.includes('title="Ana Carolina de Albuquerque'));
  assert.equal(count(render({ view: 'month', shifts }), 'scope="col"'), 7);
});

test('month and week both offer full operational details only in the inspector', () => {
  for (const view of ['week', 'month']) {
    const html = render({ view, shifts: [{ ...base, status: 'pending' }], doctorWarnings: new Map([[base.doctorId, { warning: true, blocked: false }]]), focus: { day, nonce: 1 } });
    const [grid, inspector] = html.split('<dialog');
    assert.ok(!grid.includes('Aguardando confirmação'));
    assert.ok(!grid.includes('Pendência documental'));
    assert.ok(inspector.includes('Aguardando confirmação'));
    assert.ok(inspector.includes('Pendência documental'));
    assert.ok(inspector.includes('Copiar dia anterior'));
    assert.ok(inspector.includes('Duplicar para amanhã'));
  }
});

test('weekly rows preserve multiple sectors and their assigned doctors', () => {
  const otherSector = { ...sector, id: 'other', name: 'UTI', requiredDoctors: 1 };
  const html = table({ view: 'week', sectors: [sector, otherSector], shifts: [base, { ...assigned[1], sectorId: 'other' }] });
  assert.ok(html.includes('Cirurgia Geral - PS'));
  assert.ok(html.includes('UTI'));
  assert.ok(html.includes(doctors[0].name));
  assert.ok(html.includes(doctors[1].name));
});

let routeParams = new URLSearchParams();
const pageStore = {
  accountPreferences: { scheduleView: 'calendar' },
  hasSavedAccountPreferences: false,
  activeOrganizationId: 'org', currentUser: { id: 'viewer', type: 'tenant_user', role: 'Financeiro', email: 'viewer@example.test' },
  organizations: [{ id: 'org', name: 'Empresa de teste', settings: { requiredDocuments: [] } }],
  units: [activeUnit], sectors: [sector], documents: [], shifts: assigned,
  doctors: doctors.map(doctor => ({ ...doctor, organizationId: 'org', email: `${doctor.id}@example.test`, specialty: 'Cirurgia Geral', linkedUnits: ['unit'] })),
};
sourceMocks.set('@/store/useStore', { useStore: selector => selector ? selector(pageStore) : pageStore });
sourceMocks.set('next/navigation', { useSearchParams: () => routeParams, useRouter: () => ({ back: noop }) });
sourceMocks.set('@/lib/supabase/client', { createClient: () => { throw new Error('Tests must not access Supabase'); } });
sourceMocks.set('@/services/supabaseService', {});
sourceMocks.set('@/components/WorkspaceDataBoundary', { useWorkspacePeriod: noop });
sourceMocks.set('@/components/WorkspaceOverviewProvider', { useWorkspaceOverview: () => ({ live: { queue: 0, schedule: 0 }, documents: { data: { issues: [], schedule: {}, units: {} } }, reload: noop }) });
const SchedulePage = loadSource(path.join(root, 'src/app/(dashboard)/escala/page.tsx')).default;
function renderPage(query = '') {
  routeParams = new URLSearchParams(query);
  return renderToStaticMarkup(createElement(SchedulePage));
}

test('compact employment selector uses the shift or vacancy contract, including untyped entries only in Geral', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(day + 'T23:59:00Z') });
  const query = `unitId=unit&sectorId=sector&date=${day}`;
  const contracts = ['clt', 'concursado', 'pj'];
  const periods = [
    { kind: 'day', startTime: '06:00', endTime: '17:00', requiredDoctors: 5 },
    { kind: 'night', startTime: '17:00', endTime: '06:00', requiredDoctors: 4 },
  ];
  const roster = contracts.flatMap((employmentType, index) => periods.map(({ kind, startTime, endTime }) =>
    ({ ...assigned[index], id: `${employmentType}-${kind}`, employmentType, startTime, endTime })));
  const vacancy = { ...base, id: 'vacancy', doctorId: undefined, status: 'open', employmentType: 'clt' };
  const shifts = [...roster, { ...base, id: 'untyped' }, vacancy, { ...vacancy, id: 'v2', employmentType: undefined }];
  const sectors = [{ ...sector, coveragePeriods: periods }];
  const original = { shifts: pageStore.shifts, sectors: pageStore.sectors };
  Object.assign(pageStore, { shifts, sectors });
  try {
    for (const employment of ['', ...contracts]) {
      const url = query + (employment ? '&contratacao=' + employment : '');
      for (const view of ['day', 'week', 'month', 'list']) {
        const html = renderPage(url + '&view=' + view);
        assert.equal(count(html, 'aria-label="Vínculo do plantão"'), 1);
        const selector = html.match(/<select[^>]*aria-label="Vínculo do plantão"[^>]*>(.*?)<\/select>/)?.[1];
        assert.equal(count(selector, '<option'), 4);
        assert.match(selector, new RegExp(`value="${employment}" selected=""`));
        assert.equal(html.includes('>Etiquetas</button>'), !employment);
        assert.ok(html.includes(`data-schedule-employment="${employment || 'general'}"`));
        assert.doesNotMatch(html, /Modalidade de contratação/);
        assert.equal(count(html, 'data-schedule-tone="day"'), employment ? 1 : 4);
        assert.equal(count(html, 'data-schedule-tone="night"'), employment ? 1 : 3);
        const vacancyTone = view === 'list' ? 'unpublished' : 'available';
        assert.equal(count(html, `data-schedule-tone="${vacancyTone}"`), !employment ? 2 : employment === 'clt' ? 1 : 0);
        if (employment) assert.doesNotMatch(html, /Posto previsto por criar/);
      }
      for (const mobile of [false, true]) {
        const html = table({ shifts, sectors, employment, mobile, view: 'week' });
        assert.equal(count(html, 'data-schedule-tone="available"'), !employment ? 2 : employment === 'clt' ? 1 : 0);
        for (const [index, contract] of contracts.entries()) {
          assert.equal(count(html, doctors[index].name), employment ? Number(employment === contract) * 2 : index ? 2 : 3);
        }
      }
    }
    const master = renderPage(query + '&contratacao=pj&mode=master');
    assert.doesNotMatch(master, /Vínculo do plantão|data-schedule-employment/);
    const empty = renderPage(query + '&contratacao=clt&view=day&specialty=Ortopedia');
    assert.match(empty, /value="clt" selected=""/);
    assert.match(empty, /Nenhum plantão ou vaga corresponde/);
  } finally {
    Object.assign(pageStore, original);
  }
});

test('schedule page initially renders only scope selection, without a calendar or administrative controls', () => {
  const html = renderPage();
  assert.ok(html.includes('Selecione a unidade e pelo menos um setor para visualizar a escala.'));
  assert.ok(html.includes('Selecione a unidade'));
  assert.ok(html.includes('Selecione os setores'));
  assert.ok(!html.includes('<table'));
  assert.ok(!html.includes('Gerenciar escala'));
  assert.ok(!html.includes('Pendências e cobertura'));
  assert.ok(!html.includes(doctors[0].name));
  assert.ok(!renderPage('unitId=unit').includes('<table'));
  assert.ok(!renderPage('unitId=unit&sectorId=foreign').includes('<table'));
});

test('a valid selected scope renders the actual calendar and keeps operational indicators outside it', () => {
  for (const view of ['week', 'month']) {
    const html = renderPage(`unitId=unit&sectorId=sector&date=${day}&view=${view}`);
    assert.ok(html.includes('<table'));
    assert.ok(html.includes(doctors[0].name));
    assert.ok(!html.includes('Selecione a unidade e o setor para visualizar a escala.'));
    assert.ok(html.includes('Pendências e cobertura'));
    assert.ok(html.indexOf('</table>') < html.indexOf('Filtros avançados'));
    assert.ok(html.indexOf('Filtros avançados') < html.indexOf('Pendências e cobertura'));
    const grid = html.match(/<table[\s\S]*?<\/table>/)?.[0];
    assert.ok(!grid.includes('Confirmação pendente'));
  }
});

test('the personal schedule view is used unless the link requests a specific calendar view', () => {
  const query = `unitId=unit&sectorId=sector&date=${day}`;
  pageStore.accountPreferences = { scheduleView: 'list' };
  pageStore.hasSavedAccountPreferences = true;
  try {
    const list = renderPage(query);
    assert.ok(list.includes('id="plantao"'));
    assert.ok(!list.includes('<table'));
    assert.ok(renderPage(query + '&view=month').includes('<table'));
  } finally {
    pageStore.accountPreferences = { scheduleView: 'calendar' };
    pageStore.hasSavedAccountPreferences = false;
  }
});

const { ScheduleHistoryEvent } = loadSource(path.join(root, 'src/components/schedule/ScheduleHistory.tsx'));
const auditEntry = {
  id: 42, entity_id: 'shift-1', shift_id: 'shift-1', action: 'doctor_replaced', actor_id: 'user-1', actor_name: 'Gestão de validação', actor_role: 'Gerente',
  origin: 'approval', organization_id: 'org', organization: 'Empresa fictícia', correlation_id: 'server-transaction-123', unit: 'Hospital registrado', sector: 'Cirurgia',
  shift_date: '2026-11-23', created_at: '2026-11-18T17:35:00Z', previous: { doctor: 'Dra. Ana Completa' }, next: { doctor: 'Dr. Bruno Completo' },
};
test('history presents structured changes, company, server correlation and Sao Paulo time', () => {
  const html = renderToStaticMarkup(createElement(ScheduleHistoryEvent, { entry: auditEntry, units: [], sectors: [] }));
  for (const value of ['Gestão de validação', 'Gerente', 'Empresa fictícia', 'Hospital registrado', 'Dra. Ana Completa', 'Dr. Bruno Completo', '14:35:00', 'server-transaction-123', 'shift-1', 'user-1']) assert.ok(html.includes(value), value);
  assert.ok(!html.includes('Reverter'));
});
test('automatic history identifies the system and legacy events do not fabricate a correlation', () => {
  const html = renderToStaticMarkup(createElement(ScheduleHistoryEvent, { entry: { ...auditEntry, origin: 'cron', actor_id: null, actor_name: null, actor_role: null, correlation_id: null }, units: [], sectors: [] }));
  assert.ok(html.includes('Sistema — Geração automática'));
  assert.ok(!html.includes('Gestão de validação'));
  assert.ok(!html.includes('Correlação:'));
});

test('dashboard totals and schedule filters partition active unassigned shifts only', () => {
  const start = '2031-02-04T04:15:00Z';
  const now = Date.parse(start);
  const slot = { id: 'published', status: 'open', approvalStartedAt: '2031-02-04T04:16:00Z', vacancyEligible: true };
  const shifts = [slot, { ...slot, id: 'past', approvalStartedAt: start },
    { ...slot, id: 'hidden', vacancyEligible: false }, { ...slot, id: 'paid', paymentStatus: 'paid' },
    { ...slot, id: 'cancelled', status: 'cancelled' }, { ...slot, id: 'assigned', doctorId: 'doctor', status: 'confirmed' }];
  const context = { now, availableVacancyIds: new Set(['past', 'paid', 'published']) };
  assert.deepEqual(vacancyCounts(shifts, context), { open: 1, uncovered: 1, unavailable: 2 });
  for (const [statusFilter, expected] of Object.entries({ open: ['published'], uncovered: ['past'], unavailable: ['hidden', 'paid'] })) {
    const filters = { statusFilter, coverageFilter: 'all', documentFilter: 'all' };
    assert.deepEqual(shifts.filter(item => scheduleShiftMatches(item, {}, {}, filters, context)).map(item => item.id), expected);
    for (const id of expected) assert.equal(scheduleVacancy(shifts.find(item => item.id === id), { now }).label, vacancyLabels[statusFilter]);
  }
});

test('portal cards and details expire at the segment start and never reopen a server-closed vacancy', () => {
  const slot = { status: 'open', upcoming: true, starts_at: '2031-02-04T00:15:00-04:00' };
  const now = Date.parse('2031-02-04T04:15:00Z');
  assert.equal(portalSlot(slot, now - 1).status, 'open');
  assert.deepEqual(portalSlot(slot, now), { ...slot, upcoming: false, status: 'uncovered' });
  assert.equal(portalSlot({ ...slot, status: 'unavailable' }, now - 1).status, 'unavailable');
  assert.equal(portalSlot({ ...slot, upcoming: false }, now - 1).status, 'uncovered');
  assert.equal(portalSlot({ status: 'open', upcoming: false }, now).status, 'uncovered');
  assert.equal(portalSlot({ ...slot, starts_at: 'invalid' }, now).status, 'unavailable');
  for (const status of ['confirmed', 'exchange', 'cancelled', 'completed', 'pending']) {
    assert.equal(portalSlot({ ...slot, status }, now).status, status);
  }
});
