import test from 'node:test';
import assert from 'node:assert/strict';
import { allowed, calendarDays, formatField, maskField, offsetDay, parseField, periods, shiftMonth } from '../src/components/selection/calendar.ts';
import { coverageMinutes, coveragePlanInterval } from '../src/lib/fractionalCoverage.ts';
import { coverageLocalDate, coverageClock } from '../src/lib/coverageDraft.ts';

test('campos brasileiros preservam os valores civis em formulários', () => {
  for (const [type, input, masked, value] of [
    ['date','29022028','29/02/2028','2028-02-29'],
    ['month','022028','02/2028','2028-02'],
    ['time','0003','00:03','00:03'],
    ['datetime-local','311220282359','31/12/2028 23:59','2028-12-31T23:59'],
  ]) {
    assert.equal(maskField(input,type),masked);
    assert.equal(parseField(masked,type),value);
    assert.equal(formatField(value,type),masked);
    assert.equal(maskField(value,type),masked);
    assert.equal(parseField('',type),'');
  }
});

test('datas incompletas, dias inexistentes e relógios fora dos limites não são normalizados', () => {
  for (const date of ['29/02/1900','29/02/2027','31/04/2028','00/12/2024','01/13/2025','29/02/20']) assert.equal(parseField(date,'date'),null);
  assert.equal(parseField('29/02/2000','date'),'2000-02-29');
  for (const clock of ['23:60','24:00','25:15','15:9']) assert.equal(parseField(clock,'time'),null);
  assert.equal(parseField('00/2028','month'),null);
  assert.equal(parseField('01/01/2028 24:00','datetime-local'),null);
  assert.ok(!allowed('2028-01-02','2028-01-03'));
  assert.ok(!allowed('2028-01-02',undefined,'2028-01-01'));
  assert.ok(allowed('2028-01-02','2028-01-02','2028-01-02'));
});

test('mudança de mês limita o dia e inclui os dias adjacentes', () => {
  assert.equal(shiftMonth('2028-01-31',1),'2028-02-29');
  assert.equal(shiftMonth('2028-02-29',12),'2029-02-28');
  assert.equal(shiftMonth('2028-01-01',-1),'2027-12-01');
  assert.equal(offsetDay('2028-12-31',1),'2029-01-01');
  const grid = calendarDays('2028-02-29');
  assert.equal(grid.length,42);
  assert.equal(grid[0],'2028-01-30');
  assert.equal(grid[30],'2028-02-29');
});

test('períodos inclusivos atravessam mês, ano e fevereiro bissexto', () => {
  assert.deepEqual(periods('2028-03-01').at(-1),['Mês anterior','2028-02-01','2028-02-29']);
  assert.deepEqual(periods('2028-01-02')[2],['Últimos 7 dias','2027-12-27','2028-01-02']);
  assert.deepEqual(periods('2028-01-02')[3],['Últimos 30 dias','2027-12-04','2028-01-02']);
});

test('plantão noturno usa a data da unidade e mantém minutos exatos após a meia-noite', () => {
  for (const zone of ['America/Sao_Paulo','America/Manaus','America/Rio_Branco']) {
    const plan = { date: parseField('29/02/2028','date'), startTime: parseField('19:07','time'), endTime: parseField('07:12','time') };
    const span = coveragePlanInterval(plan,zone);
    assert.equal(coverageMinutes(span),725);
    assert.equal(coverageLocalDate(span.start,zone),'2028-02-29');
    assert.equal(coverageLocalDate(span.end,zone),'2028-03-01');
    assert.equal(coverageClock(span.end,zone),'07:12');
  }
});
